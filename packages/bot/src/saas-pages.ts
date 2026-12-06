// ===== QY-quant SaaS：独立登录 / 注册 / 管理页 =====
// 这些页面由 Fastify 直接 serve（/login /register /admin），
// 用 fetch 调 tRPC auth 路由。登录成功后把 "Bearer <jwt>" 写入
// localStorage["ADMIN_PASSWORD"]，主 UI 的 tRPC client 自动带上。

import type { FastifyInstance } from "fastify";

// ---------- 共享 tRPC 调用工具（内联到页面脚本）----------
const TRPC_FETCH_JS = `
  // 从 window.location.origin 推导后端地址（同源部署）
  const BASE = (window.location.origin).replace(/^http/, 'http');
  async function callTrpc(path, json, token, isMutation) {
    const url = BASE + '/api/trpc/' + path;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = token;
    // tRPC 11 约定: query 走 GET(无 body), mutation 走 POST(单调用 { json })
    let res;
    if (isMutation) {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ json: json ?? {} }),
      });
    } else {
      res = await fetch(url, { method: 'GET', headers });
    }
    if (!res.ok) {
      // tRPC 错误
      let msg = res.status + ' ' + res.statusText;
      try {
        const j = await res.json();
        if (j?.error?.json?.message) msg = j.error.json.message;
      } catch (e) {}
      throw new Error(msg);
    }
    const data = await res.json();
    return data?.result?.data?.json ?? data?.result ?? null;
  }
  function saveToken(jwt) {
    localStorage.setItem('ADMIN_PASSWORD', 'Bearer ' + jwt);
  }
  function loadToken() {
    return localStorage.getItem('ADMIN_PASSWORD') || '';
  }
  function clearToken() {
    localStorage.removeItem('ADMIN_PASSWORD');
  }
`;

// ---------- 登录页 ----------
const loginHtml = (title: string, mode: "login" | "register") => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title} - OpenTrader</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
    min-height: 100vh; display: flex; align-items: center; justify-content: center; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 16px;
    padding: 36px 32px; width: 100%; max-width: 400px; box-shadow: 0 20px 60px rgba(0,0,0,.4); }
  h1 { font-size: 22px; color: #f1f5f9; margin-bottom: 4px; }
  .sub { color: #94a3b8; font-size: 13px; margin-bottom: 24px; }
  label { display: block; color: #cbd5e1; font-size: 13px; margin: 14px 0 6px; }
  input { width: 100%; padding: 11px 13px; border-radius: 8px; border: 1px solid #334155;
    background: #0f172a; color: #f1f5f9; font-size: 14px; outline: none; }
  input:focus { border-color: #38bdf8; }
  button { width: 100%; margin-top: 22px; padding: 12px; border: none; border-radius: 8px;
    background: #38bdf8; color: #0f172a; font-size: 15px; font-weight: 600; cursor: pointer; }
  button:hover { background: #0ea5e9; }
  button:disabled { opacity: .5; cursor: not-allowed; }
  .msg { font-size: 13px; margin-top: 14px; min-height: 18px; text-align: center; }
  .msg.err { color: #f87171; } .msg.ok { color: #4ade80; }
  .switch { text-align: center; margin-top: 18px; font-size: 13px; color: #94a3b8; }
  .switch a { color: #38bdf8; text-decoration: none; }
  .brand { text-align: center; font-size: 12px; color: #64748b; margin-top: 22px; }
</style>
</head>
<body>
<div class="card">
  <h1>${mode === "login" ? "登录 OpenTrader" : "注册账号"}</h1>
  <div class="sub">${mode === "login" ? "使用你的账号登录，开始管理交易机器人" : "创建新账号，兑换卡密后即可使用"}</div>
  <form id="form">
    <label>邮箱</label>
    <input type="email" id="email" name="email" placeholder="you@example.com" required autocomplete="email" />
    ${mode === "register" ? `<label>昵称（可选）</label><input type="text" id="displayName" name="displayName" placeholder="可选" />` : ""}
    <label>密码</label>
    <input type="password" id="password" name="password" placeholder="${mode === "register" ? "至少 8 位" : "你的密码"}" required autocomplete="current-password" />
    <button type="submit" id="btn">${mode === "login" ? "登录" : "注册"}</button>
  </form>
  <div class="msg" id="msg"></div>
  <div class="switch">
    ${mode === "login" ? '没有账号？<a href="/register">立即注册</a>' : '已有账号？<a href="/login">去登录</a>'}
  </div>
  <div class="brand">© OpenTrader · 24 小时自动化托管</div>
</div>
<script>
${TRPC_FETCH_JS}
const mode = "${mode}";
const form = document.getElementById("form");
const msg = document.getElementById("msg");
const btn = document.getElementById("btn");
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;
  const displayName = document.getElementById("displayName")?.value.trim();
  msg.className = "msg"; msg.textContent = "提交中…";
  btn.disabled = true;
  try {
    const payload = { email, password };
    if (displayName) payload.displayName = displayName;
    const r = await callTrpc("auth." + (mode === "login" ? "login" : "register"), payload, null, true);
    if (!r?.token) throw new Error("未返回 token");
    saveToken(r.token);
    msg.className = "msg ok";
    msg.textContent = mode === "login" ? "登录成功，进入控制台…" : "注册成功，请登录…";
    setTimeout(() => {
      if (mode === "login") window.location.href = "/";
      else { window.location.href = "/login"; }
    }, 700);
  } catch (err) {
    msg.className = "msg err";
    msg.textContent = String(err?.message || err);
  } finally {
    btn.disabled = false;
  }
});
</script>
</body>
</html>`;

// ---------- 后台管理页 ----------
const adminHtml = () => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>卡密管理 - OpenTrader</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: #0f172a; color: #e2e8f0; padding: 28px; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  .sub { color: #94a3b8; font-size: 13px; margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 20px; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 22px; }
  .card h2 { font-size: 15px; color: #cbd5e1; margin-bottom: 14px; }
  label { display: block; color: #94a3b8; font-size: 12px; margin: 10px 0 5px; }
  select, input[type=number] { width: 100%; padding: 9px 11px; border-radius: 8px;
    border: 1px solid #334155; background: #0f172a; color: #f1f5f9; font-size: 14px; }
  button { margin-top: 14px; padding: 10px 16px; border: none; border-radius: 8px;
    background: #38bdf8; color: #0f172a; font-weight: 600; cursor: pointer; font-size: 14px; }
  button:hover { background: #0ea5e9; }
  .out { margin-top: 16px; font-size: 12px; color: #4ade80; word-break: break-all; }
  .csv { margin-top: 10px; background: #0f172a; border: 1px solid #334155; border-radius: 8px;
    padding: 12px; font-family: monospace; font-size: 12px; white-space: pre-wrap; max-height: 220px; overflow: auto; }
  .err { color: #f87171; margin-top: 10px; font-size: 13px; }
  .login-hint { margin-bottom: 18px; font-size: 13px; color: #94a3b8; }
  .login-hint a { color: #38bdf8; }
  .members { margin-top: 20px; }
  .members h2 { font-size: 16px; color: #f1f5f9; margin-bottom: 12px; }
  .summary { font-size: 13px; color: #94a3b8; margin-bottom: 12px; }
  .summary b { color: #38bdf8; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid #334155; vertical-align: middle; }
  th { color: #64748b; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
  td { color: #cbd5e1; }
  tr:hover td { background: #243249; }
  .tag { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 600; }
  .tag.active { background: #14532d; color: #4ade80; }
  .tag.inactive { background: #450a0a; color: #f87171; }
  .tag.lifetime { background: #312e81; color: #a5b4fc; }
  .tag.close { background: #78350f; color: #fbbf24; }
  .tag.role { background: #1e3a5f; color: #7dd3fc; }
  .muted { color: #64748b; }
</style>
</head>
<body>
<h1>🔑 卡密管理后台</h1>
<div class="sub">批量生成卡密 · 导出 CSV · 查看会员状态（仅管理员）</div>
<div class="login-hint" id="hint"></div>
<div class="grid">
  <div class="card">
    <h2>生成卡密</h2>
    <label>套餐</label>
    <select id="plan">
      <option value="MONTHLY">月卡 (30 天 / 3 bot)</option>
      <option value="QUARTERLY">季卡 (90 天 / 5 bot)</option>
      <option value="YEARLY">年卡 (365 天 / 10 bot)</option>
      <option value="LIFETIME">永久卡 (无限期 / 20 bot)</option>
    </select>
    <label>数量</label>
    <input type="number" id="count" value="10" min="1" max="1000" />
    <label>前缀（可选）</label>
    <input type="text" id="prefix" placeholder="如 VIP / LIFETIME" />
    <button id="gen">生成</button>
    <div class="out" id="out"></div>
    <div class="csv" id="csv" hidden></div>
    <div class="err" id="err"></div>
  </div>
  <div class="card">
    <h2>当前会员状态</h2>
    <div class="csv" id="status">加载中…</div>
    <button id="refresh">刷新</button>
  </div>
</div>

<div class="members">
  <div style="display:flex;justify-content:space-between;align-items:center;">
    <h2>👥 用户 / 会员列表</h2>
    <button id="load-members" style="margin-top:0;padding:7px 14px;">加载列表</button>
  </div>
  <div class="summary" id="members-summary">点击「加载列表」查看注册用户。</div>
  <table id="members-table">
    <thead>
      <tr>
        <th>ID</th>
        <th>邮箱</th>
        <th>昵称</th>
        <th>角色</th>
        <th>会员状态</th>
        <th>到期 / 永久</th>
        <th>上限</th>
        <th>机器人(运行/总)</th>
        <th>已兑换卡密</th>
      </tr>
    </thead>
    <tbody id="members-body"><tr><td colspan="9" class="muted">加载中…</td></tr></tbody>
  </table>
</div>
<script>
${TRPC_FETCH_JS}
const token = loadToken();
const hint = document.getElementById("hint");
if (!token) {
  hint.innerHTML = '⚠️ 未检测到管理员登录态。<a href="/login">去登录</a>（需管理员账号）。';
}
document.getElementById("gen").addEventListener("click", async () => {
  const plan = document.getElementById("plan").value;
  const count = parseInt(document.getElementById("count").value, 10);
  const prefix = document.getElementById("prefix").value.trim();
  const out = document.getElementById("out");
  const csv = document.getElementById("csv");
  const err = document.getElementById("err");
  err.textContent = ""; out.textContent = "生成中…"; csv.hidden = true;
  try {
    const payload = { plan, count };
    if (prefix) payload.prefix = prefix;
    const r = await callTrpc("auth.generateCodes", payload, token, true);
    if (!r) throw new Error("无返回");
    out.textContent = "已生成 " + r.generated + " 个卡密：";
    csv.textContent = r.csv; csv.hidden = false;
  } catch (e) {
    out.textContent = "";
    err.textContent = String(e?.message || e);
  }
});
document.getElementById("refresh").addEventListener("click", loadStatus);
async function loadStatus() {
  const el = document.getElementById("status");
  try {
    const r = await callTrpc("auth.status", null, token, false);
    if (!r) { el.textContent = "无登录态"; return; }
    el.textContent =
      "会员：" + (r.active ? "✅ 激活" : "❌ 未激活") +
      (r.isLifetime ? "（永久）" : "") +
      "\\n到期：" + (r.vipExpireAt ? new Date(r.vipExpireAt).toLocaleString() : "—") +
      "\\n并发上限 maxBots：" + r.maxBots +
      "\\n运行中机器人：" + r.enabledBots +
      (r.isCloseOnly ? "\\n⚠️ 仅平仓模式" : "");
  } catch (e) {
    el.textContent = "加载失败：" + String(e?.message || e);
  }
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
document.getElementById("load-members").addEventListener("click", loadMembers);
async function loadMembers() {
  const body = document.getElementById("members-body");
  const summary = document.getElementById("members-summary");
  try {
    const r = await callTrpc("auth.userList", null, token, false);
    if (!r) { body.innerHTML = '<tr><td colspan="9" class="muted">无登录态</td></tr>'; return; }
    const activeCount = r.users.filter((u) => u.active).length;
    summary.innerHTML =
      "共 <b>" + r.totalUsers + "</b> 位注册用户 · <b>" + activeCount + "</b> 位会员激活中 · 未使用卡密库存 <b>" + r.unusedCodes + "</b>";
    body.innerHTML = r.users.map((u) => {
      let statusTag;
      if (u.isLifetime) statusTag = '<span class="tag lifetime">永久会员</span>';
      else if (u.active) statusTag = '<span class="tag active">激活中</span>';
      else if (u.botEnabled > 0) statusTag = '<span class="tag close">仅平仓</span>';
      else statusTag = '<span class="tag inactive">未激活</span>';
      const roleTag = u.role === "Admin" ? '<span class="tag role">管理员</span>' : '<span class="muted">普通用户</span>';
      const expire = u.isLifetime ? "永久" : (u.vipExpireAt ? new Date(u.vipExpireAt).toLocaleString() : "—");
      return "<tr>" +
        "<td>" + u.id + "</td>" +
        "<td>" + esc(u.email) + "</td>" +
        "<td>" + (u.displayName ? esc(u.displayName) : '<span class="muted">—</span>') + "</td>" +
        "<td>" + roleTag + "</td>" +
        "<td>" + statusTag + "</td>" +
        "<td>" + esc(expire) + "</td>" +
        "<td>" + u.maxBots + "</td>" +
        "<td>" + u.botEnabled + " / " + u.botTotal + "</td>" +
        "<td>" + u.redeemedCodes + "</td>" +
        "</tr>";
    }).join("");
  } catch (e) {
    body.innerHTML = '<tr><td colspan="9" class="err">加载失败：' + esc(e?.message || e) + "</td></tr>";
  }
}
loadStatus();
</script>
</body>
</html>`;

export interface SaasPagesOptions {
  /** 是否启用 SaaS 页面（默认 true）。关闭时这些路由不注册。 */
  enabled?: boolean;
}

export function registerSaasPages(app: FastifyInstance, options: SaasPagesOptions = {}) {
  const enabled = options.enabled ?? true;
  if (!enabled) return;

  app.get("/login", async (_req, reply) => {
    reply.header("Content-Type", "text/html; charset=utf-8");
    return loginHtml("登录", "login");
  });

  app.get("/register", async (_req, reply) => {
    reply.header("Content-Type", "text/html; charset=utf-8");
    return loginHtml("注册", "register");
  });

  app.get("/admin", async (_req, reply) => {
    reply.header("Content-Type", "text/html; charset=utf-8");
    return adminHtml();
  });
}

// ===== SaaS 独立页面结束 =====
