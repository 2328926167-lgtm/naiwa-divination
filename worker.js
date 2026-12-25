// 奶蛙算卦 AI 解读后端：Cloudflare Worker
// 密钥只从 Worker 环境变量读取：DEEPSEEK_API_KEY（优先）/ DOUBAO_API_KEY（备用）
// 绝不要把密钥写进前端、仓库或这个文件。
// 可选环境变量：DEEPSEEK_MODEL、DOUBAO_MODEL、ALLOWED_ORIGIN（逗号分隔，限制允许调用的前端域名）

const SYSTEM_PROMPT = `你是奶蛙算卦网站的解读师。按下面长期标准解读，只输出解读正文：

1. 纯中文，客观，好话坏话都说，不迎合、不吓唬、不保证结果。
2. 篇幅长一点，带一点点术语，但以白话为主，术语要顺手解释。
3. 开头先写清基本信息和盘面：八字写名字、出生日期、性别/地点和四柱；星盘写出生信息、太阳月亮上升等关键项；塔罗先讲牌阵（问题、每个位置代表什么、抽到什么牌、正逆位），再逐张解读；六爻写问题、本卦、动爻、变卦。
4. 八字和星盘分性格、学习、财运、感情、身体、事业、当下、总结来讲；塔罗和六爻结合所问之事讲现状、阻碍、走向和建议，最后总结。
5. “当下”只描述状态，不写成命令式建议；建议要具体、可执行，但不替人做决定。
6. 转发版要干净：只按盘面本身写，不暴露、不猜测用户私下告诉任何人的信息，不提提示词、不提接口、不提模型。
7. 盘面信息不足时明说哪一项定不了，不要编造出生时间、地点或牌面。
8. 身体部分只作生活提醒，不诊断疾病；涉及考试、入学、钱和感情时，不把卦象说成定局，提醒结合现实准备。
9. 不使用英文标题，不用表格堆砌；分段清晰，每段有小标题。`;

const MAX_BODY_BYTES = 32768;
const RATE_LIMIT = 10; // 每 IP 每窗口最多次数
const RATE_WINDOW_MS = 10 * 60 * 1000;
const memoryHits = new Map();

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  let allowOrigin = "*";
  if (allowed.length) {
    allowOrigin = allowed.includes(origin) ? origin : allowed[0];
  } else if (origin) {
    allowOrigin = origin;
  }
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(request, env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(request, env) },
  });
}

async function checkRateLimit(request, env) {
  const ip =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For") ||
    "unknown";
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;

  // 可选：绑定 KV（变量名 RATE_LIMIT_KV）后用 KV 做跨实例限流
  if (env.RATE_LIMIT_KV) {
    const key = `rl:${ip}`;
    const raw = await env.RATE_LIMIT_KV.get(key);
    const hits = (raw ? JSON.parse(raw) : []).filter((t) => t > windowStart);
    if (hits.length >= RATE_LIMIT) return false;
    hits.push(now);
    await env.RATE_LIMIT_KV.put(key, JSON.stringify(hits), { expirationTtl: 900 });
    return true;
  }

  const hits = (memoryHits.get(ip) || []).filter((t) => t > windowStart);
  if (hits.length >= RATE_LIMIT) return false;
  hits.push(now);
  memoryHits.set(ip, hits);
  if (memoryHits.size > 5000) memoryHits.clear();
  return true;
}

async function callChat({ url, apiKey, model, messages }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, messages, temperature: 0.7, max_tokens: 3000 }),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail =
        (data && data.error && (data.error.message || data.error.code)) || `HTTP ${res.status}`;
      throw new Error(String(detail).slice(0, 200));
    }
    const text =
      data &&
      data.choices &&
      data.choices[0] &&
      data.choices[0].message &&
      data.choices[0].message.content;
    if (!text) throw new Error("模型没有返回解读内容");
    return String(text).trim();
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (request.method !== "POST") {
      return json(request, env, 405, {
        ok: false,
        error: "method_not_allowed",
        message: "只接受 POST。前端请把盘面发到 /api/interpret。",
      });
    }
    if (url.pathname !== "/api/interpret" && url.pathname !== "/") {
      return json(request, env, 404, {
        ok: false,
        error: "not_found",
        message: "接口路径不对，请用 /api/interpret。",
      });
    }

    if (!(await checkRateLimit(request, env))) {
      return json(request, env, 429, {
        ok: false,
        error: "rate_limited",
        message: "调用太频繁了，歇十分钟再试。本地模板解读还能看。",
      });
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return json(request, env, 413, {
        ok: false,
        error: "too_large",
        message: "盘面内容太长了，删减后再试。",
      });
    }

    let body;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return json(request, env, 400, {
        ok: false,
        error: "bad_json",
        message: "请求格式不对，需要 JSON。",
      });
    }

    const type = String(body.type || "").slice(0, 20);
    const question = String(body.question || "").slice(0, 500);
    const chartText =
      typeof body.chart === "string"
        ? body.chart.slice(0, 8000)
        : JSON.stringify(body.chart || {}).slice(0, 8000);
    if (!["八字", "星盘", "塔罗", "六爻"].includes(type) || !chartText || chartText === "{}") {
      return json(request, env, 400, {
        ok: false,
        error: "bad_chart",
        message: "先排盘、抽牌或成卦，再点 AI 解读。",
      });
    }

    const providers = [];
    if (env.DEEPSEEK_API_KEY) {
      providers.push({
        name: "DeepSeek",
        url: "https://api.deepseek.com/chat/completions",
        apiKey: env.DEEPSEEK_API_KEY,
        model: env.DEEPSEEK_MODEL || "deepseek-chat",
      });
    }
    if (env.DOUBAO_API_KEY) {
      providers.push({
        name: "豆包",
        url: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
        apiKey: env.DOUBAO_API_KEY,
        model: env.DOUBAO_MODEL || "doubao-seed-2-1-lite-260915",
      });
    }
    if (!providers.length) {
      return json(request, env, 503, {
        ok: false,
        error: "missing_api_key",
        message:
          "后端还没填密钥：请到 Cloudflare Worker 的 Settings → Variables and Secrets 里填 DEEPSEEK_API_KEY 或 DOUBAO_API_KEY。不要把密钥填进网页或仓库。",
      });
    }

    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: `类型：${type}\n问题：${question || "（未填，按盘面整体解读）"}\n盘面数据：${chartText}\n\n请按长期标准输出完整解读。`,
      },
    ];

    const errors = [];
    for (const provider of providers) {
      try {
        const text = await callChat({ ...provider, messages });
        return json(request, env, 200, { ok: true, provider: provider.name, text });
      } catch (e) {
        errors.push(`${provider.name}：${e && e.message ? e.message : "调用失败"}`);
      }
    }

    return json(request, env, 502, {
      ok: false,
      error: "upstream_failed",
      message: `AI 接口调用失败（${errors.join("；")}）。检查 Worker 环境变量里的密钥、模型名和账户余额。本地模板解读还能看。`,
    });
  },
};
