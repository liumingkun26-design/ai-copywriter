/* ============================================================
   AI 智能文案生成器 - 主逻辑脚本（安全代理版）
   API Key 在服务端 .env，浏览器不可见 / 次数服务端校验
   启动：node server.js  →  http://localhost:3000
   ============================================================ */

(function () {
  'use strict';

  /* ==================== DOM 引用 ==================== */
  var presetSelect  = document.getElementById('presetSelect');
  var toneTabs      = document.getElementById('toneTabs');
  var keywordInput  = document.getElementById('keyword');
  var charCount     = document.getElementById('charCount');
  var btnGenerate   = document.getElementById('btnGenerate');
  var resultSection = document.getElementById('resultSection');
  var resultContent = document.getElementById('resultContent');
  var loadingOverlay= document.getElementById('loadingOverlay');
  var btnCopy       = document.getElementById('btnCopy');
  var btnRegenerate = document.getElementById('btnRegenerate');
  var remainCount   = document.getElementById('remainCount');
  var usageWarning  = document.getElementById('usageWarning');
  var payModal      = document.getElementById('payModal');
  var toast         = document.getElementById('toast');

  /* ==================== 配置常量 ==================== */
  var API_GENERATE = '/api/generate';
  var API_USAGE    = '/api/usage';
  var MAX_FREE_PER_DAY = 3;

  // 风格语气数据
  var toneMap = {
    moments: [
      { value: '轻松日常', label: '轻松日常' },
      { value: '温暖治愈', label: '温暖治愈' },
      { value: '幽默搞笑', label: '幽默搞笑' },
      { value: '文艺清新', label: '文艺清新' }
    ],
    video: [
      { value: '激情带货', label: '激情带货' },
      { value: '故事叙述', label: '故事叙述' },
      { value: '悬念钩子', label: '悬念钩子' },
      { value: '直击痛点', label: '直击痛点' }
    ],
    work: [
      { value: '正式汇报', label: '正式汇报' },
      { value: '干练简洁', label: '干练简洁' },
      { value: '低调谦虚', label: '低调谦虚' },
      { value: '鼓舞人心', label: '鼓舞人心' }
    ],
    soft: [
      { value: '种草推荐', label: '种草推荐' },
      { value: '深度测评', label: '深度测评' },
      { value: '情感共鸣', label: '情感共鸣' },
      { value: '数据说话', label: '数据说话' }
    ]
  };

  var presetLabels = {
    moments: '朋友圈文案',
    video:   '短视频标题',
    soft:    '电商产品描述',
    work:    '职场朋友圈'
  };

  // 当前状态
  var currentCategory = 'moments';
  var currentTone     = '轻松日常';
  var isGenerating    = false;
  var btnGenerateOriginal = '';

  /* ==================== Toast ==================== */
  var toastTimer = null;
  function showToast(msg, type) {
    if (toastTimer) clearTimeout(toastTimer);
    toast.textContent = msg;
    toast.className = 'toast ' + (type || '');
    void toast.offsetWidth;
    toast.classList.add('show');
    toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2000);
  }

  /* ==================== 付费弹窗 ==================== */
  function showPayModal() { payModal.style.display = 'flex'; }
  function hidePayModal() { payModal.style.display = 'none'; }

  /* ==================== 代理 API 调用 ==================== */

  /** GET /api/usage —— 服务端查询今日剩余次数 */
  async function fetchUsage() {
    try {
      var resp = await fetch(API_USAGE);
      if (!resp.ok) return;
      var data = await resp.json();
      setRemaining(data.remaining);
    } catch (_) { /* 网络不通时不阻塞 */ }
  }

  /** POST /api/generate —— 调用代理生成文案 */
  async function callProxyGenerate(keyword, category, tone) {
    var resp = await fetch(API_GENERATE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyword: keyword, category: category, tone: tone })
    });

    var data = await resp.json();

    // 429 → 次数用完（服务端判定）
    if (resp.status === 429) {
      setRemaining(0);
      showPayModal();
      throw new Error(data.error || '今日免费次数已用完');
    }

    if (!resp.ok) {
      throw new Error(data.error || '请求失败 (HTTP ' + resp.status + ')');
    }

    // 成功 → 同步服务端返回的剩余次数
    if (typeof data.remaining === 'number') {
      setRemaining(data.remaining);
    }

    return data.text;
  }

  /** 统一更新剩余次数徽章 + 警告文字 */
  function setRemaining(remaining) {
    remainCount.textContent = remaining;
    if (remaining === 0) {
      remainCount.style.color = '#dc2626';
      usageWarning.style.display = 'none';
    } else if (remaining <= 1) {
      remainCount.style.color = '#f59e0b';
      usageWarning.style.display = 'inline';
    } else {
      remainCount.style.color = '';
      usageWarning.style.display = 'none';
    }
  }

  /* ==================== 按钮加载态 ==================== */
  function setBtnLoading() {
    btnGenerateOriginal = btnGenerate.innerHTML;
    btnGenerate.innerHTML = '<span class="btn-spinner"></span> 生成中...';
    btnGenerate.disabled = true;
  }
  function resetBtn() {
    btnGenerate.innerHTML = btnGenerateOriginal;
    btnGenerate.disabled = false;
  }

  /* ==================== 核心：生成文案 ==================== */
  async function generate() {
    if (isGenerating) return;

    var keyword = keywordInput.value.trim();
    if (!keyword) {
      showToast('请输入关键词', 'error');
      keywordInput.focus();
      return;
    }

    isGenerating = true;
    setBtnLoading();
    resultSection.style.display = 'block';
    resultContent.innerHTML = '';
    loadingOverlay.style.display = 'flex';
    resultSection.scrollIntoView({ behavior: 'smooth', block: 'center' });

    try {
      var text = await callProxyGenerate(keyword, currentCategory, currentTone);

      // 显示文案 + 一键复制按钮
      resultContent.innerHTML =
        '<p style="white-space:pre-wrap;margin:0 0 16px 0;">' + escapeHtml(text) + '</p>' +
        '<button class="copy-inline-btn" id="copyInlineBtn">' +
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
            '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>' +
            '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>' +
          '</svg> 一键复制' +
        '</button>';
      var copyInlineBtn = document.getElementById('copyInlineBtn');
      if (copyInlineBtn) copyInlineBtn.addEventListener('click', copyResultInline);
    } catch (err) {
      console.error('生成文案出错:', err);
      if (payModal.style.display !== 'flex') {
        resultContent.innerHTML = '<p class="result-placeholder" style="color:#dc2626;">'
          + escapeHtml(err.message) + '</p>';
      }
    } finally {
      isGenerating = false;
      resetBtn();
      loadingOverlay.style.display = 'none';
    }
  }

  /* ==================== 复制 ==================== */
  async function copyResultInline() {
    var p = resultContent.querySelector('p');
    var text = p ? p.textContent.trim() : '';
    if (!text) { showToast('暂无内容可复制', 'error'); return; }

    await doCopy(text);

    var btn = document.getElementById('copyInlineBtn');
    if (btn) {
      var orig = btn.innerHTML;
      btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg> 复制成功';
      btn.style.background = '#059669';
      setTimeout(function () { btn.innerHTML = orig; btn.style.background = ''; }, 1500);
    }
  }

  async function copyResult() {
    var text = resultContent.textContent.trim();
    if (!text || text === '点击上方按钮生成精彩文案') { showToast('暂无内容可复制', 'error'); return; }
    await doCopy(text);
    showToast('复制成功', 'success');
  }

  async function doCopy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy');
      document.body.removeChild(ta);
    }
  }

  /* ==================== 工具 ==================== */
  function escapeHtml(str) {
    var map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return str.replace(/[&<>"']/g, function (m) { return map[m]; });
  }

  function renderToneTabs(category) {
    var tones = toneMap[category] || [];
    toneTabs.innerHTML = tones.map(function (t, i) {
      return '<button class="tone-tab' + (i === 0 ? ' active' : '') + '" data-tone="' + t.value + '">' + t.label + '</button>';
    }).join('');
    currentTone = tones[0] ? tones[0].value : '';
  }

  /* ==================== 事件绑定 ==================== */
  presetSelect.addEventListener('change', function () {
    currentCategory = presetSelect.value;
    renderToneTabs(currentCategory);
  });

  toneTabs.addEventListener('click', function (e) {
    var tab = e.target.closest('.tone-tab');
    if (!tab) return;
    toneTabs.querySelectorAll('.tone-tab').forEach(function (t) { t.classList.remove('active'); });
    tab.classList.add('active');
    currentTone = tab.dataset.tone;
  });

  keywordInput.addEventListener('input', function () {
    var len = keywordInput.value.length;
    charCount.textContent = len + ' / 120';
    charCount.style.color = len > 110 ? '#f59e0b' : '';
  });

  keywordInput.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); generate(); }
  });

  btnGenerate.addEventListener('click', generate);
  btnCopy.addEventListener('click', copyResult);
  btnRegenerate.addEventListener('click', generate);

  document.getElementById('modalClose').addEventListener('click', hidePayModal);
  document.getElementById('modalLater').addEventListener('click', hidePayModal);
  payModal.addEventListener('click', function (e) { if (e.target === payModal) hidePayModal(); });

  function handleUpgrade() { showToast('功能开发中，敬请期待', ''); }
  document.getElementById('btnUpgrade').addEventListener('click', handleUpgrade);
  document.getElementById('modalUpgrade').addEventListener('click', function () {
    hidePayModal(); handleUpgrade();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && payModal.style.display === 'flex') hidePayModal();
  });

  /* ==================== 初始化 ==================== */
  function init() {
    fetchUsage();
    renderToneTabs(currentCategory);
    btnGenerateOriginal = btnGenerate.innerHTML;
  }
  init();

})();
