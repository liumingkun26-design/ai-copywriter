/* ============================================================
   DeepSeek API 代理服务器
   - API Key 隔离（Render 环境变量 / 本地 .env）
   - 服务端每日免费次数校验
   - 可部署到 Render / 任意 Node 环境
   启动：node server.js  →  http://localhost:3000
   ============================================================ */
var express = require('express');
var path = require('path');
var fs = require('fs');

var app = express();
var PORT = process.env.PORT || 3000;
var MAX_FREE_PER_DAY = 3;

/* ---- 读取 .env（仅本地开发用，Render 环境变量优先级更高） ---- */
function loadEnv() {
  var envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  var lines = fs.readFileSync(envPath, 'utf-8').split('\n');
  lines.forEach(function (line) {
    var trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    var eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) return;
    var key = trimmed.slice(0, eqIdx).trim();
    var val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  });
}
loadEnv();

var DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
var DEEPSEEK_API_URL = 'https://api.deepseek.com/v1/chat/completions';

/* ---- 请求日志 ---- */
app.use(function (req, res, next) {
  var start = Date.now();
  res.on('finish', function () {
    var duration = Date.now() - start;
    console.log(new Date().toISOString().slice(0, 19).replace('T', ' ') +
      ' | ' + req.method + ' ' + req.path +
      ' | ' + res.statusCode +
      ' | ' + duration + 'ms');
  });
  next();
});

/* ---- 中间件 ---- */
app.use(express.json());
app.use(express.static(path.join(__dirname)));

/* ==================== 服务端用量追踪 ==================== */
var usageMap = {};

function getClientIp(req) {
  return req.headers['x-forwarded-for']
    ? req.headers['x-forwarded-for'].split(',')[0].trim()
    : req.ip || req.connection.remoteAddress || '127.0.0.1';
}

function getRemaining(ip) {
  var today = new Date().toISOString().slice(0, 10);
  var key = today + '|' + ip;
  var used = usageMap[key] || 0;
  return Math.max(0, MAX_FREE_PER_DAY - used);
}

function consumeOne(ip) {
  var today = new Date().toISOString().slice(0, 10);
  var key = today + '|' + ip;
  if (!usageMap[key]) usageMap[key] = 0;
  usageMap[key] += 1;
  return Math.max(0, MAX_FREE_PER_DAY - usageMap[key]);
}

setInterval(function () {
  var today = new Date().toISOString().slice(0, 10);
  Object.keys(usageMap).forEach(function (k) {
    if (!k.startsWith(today + '|')) delete usageMap[k];
  });
}, 60 * 60 * 1000);

/* ==================== API 路由 ==================== */

/** GET /api/health —— Render 健康检查 */
app.get('/api/health', function (req, res) {
  var configured = !!(DEEPSEEK_API_KEY && DEEPSEEK_API_KEY.indexOf('sk-your') === -1);
  res.json({
    status: 'ok',
    apiKey: configured ? 'configured' : 'missing',
    uptime: Math.floor(process.uptime()) + 's'
  });
});

/** GET /api/usage —— 查询今日剩余次数 */
app.get('/api/usage', function (req, res) {
  var ip = getClientIp(req);
  var remaining = getRemaining(ip);
  res.json({ remaining: remaining, maxFree: MAX_FREE_PER_DAY });
});

/** POST /api/generate —— 生成文案 */
app.post('/api/generate', async function (req, res) {
  if (!DEEPSEEK_API_KEY || DEEPSEEK_API_KEY.indexOf('sk-your') === 0) {
    return res.status(500).json({ error: '服务器未配置 DeepSeek API Key' });
  }

  var ip = getClientIp(req);
  var remaining = getRemaining(ip);
  if (remaining <= 0) {
    return res.status(429).json({
      error: '今日免费次数已用完，请明天再来或升级专业版',
      remaining: 0,
      maxFree: MAX_FREE_PER_DAY
    });
  }

  var _a = req.body, keyword = _a.keyword, category = _a.category, tone = _a.tone;
  if (!keyword || !keyword.trim()) {
    return res.status(400).json({ error: '关键词不能为空' });
  }

  var categoryMap = { moments: '朋友圈文案', video: '短视频标题', work: '职场朋友圈', soft: '电商产品描述' };
  var categoryName = categoryMap[category] || '通用';
  var systemPrompt = '你是一个专业的文案撰写助手，擅长创作' + categoryName + '。'
    + '风格要求：' + (tone || '自然') + '。'
    + '字数控制在200字以内，直接输出文案正文，不要多余的解释或前缀标签。';

  try {
    var apiResp = await fetch(DEEPSEEK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + DEEPSEEK_API_KEY
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: '请为主题"' + keyword + '"写一段' + categoryName + '，风格语气：' + (tone || '自然') }
        ],
        temperature: 0.8,
        max_tokens: 600
      })
    });

    if (!apiResp.ok) {
      var errText = await apiResp.text();
      console.error('DeepSeek API error:', apiResp.status, errText.slice(0, 200));
      return res.status(502).json({ error: 'AI 服务暂时不可用，请稍后重试' });
    }

    var data = await apiResp.json();
    var content = data.choices && data.choices[0] && data.choices[0].message
      ? data.choices[0].message.content : '';

    if (!content) {
      return res.status(502).json({ error: 'AI 返回空内容，请换个关键词再试' });
    }

    var newRemaining = consumeOne(ip);
    console.log('生成成功 | IP: ' + ip + ' | 剩余: ' + newRemaining);

    res.json({ text: content.trim(), remaining: newRemaining, maxFree: MAX_FREE_PER_DAY });

  } catch (err) {
    console.error('DeepSeek API exception:', err.message);
    res.status(502).json({ error: '连接 AI 服务失败，请检查网络后重试' });
  }
});

/* ---- 启动 ---- */
app.listen(PORT, function () {
  console.log('');
  console.log('  AI文案生成器 已启动');
  console.log('  端口: ' + PORT);
  console.log('  前端: http://localhost:' + PORT);
  console.log('  健康: http://localhost:' + PORT + '/api/health');
  console.log('  每日免费: ' + MAX_FREE_PER_DAY + ' 次');
  console.log('  API Key: ' + (DEEPSEEK_API_KEY && DEEPSEEK_API_KEY.indexOf('sk-your') === -1 ? '已配置' : '未配置'));
  console.log('');
});
