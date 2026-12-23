// Windows 前端共享增强模块：自然语言中文提醒识别、正文链接提取、木夹子精美分享图生成
(() => {
  const pad2 = (n) => String(n).padStart(2, '0');

  /**
   * 格式化 MM-dd HH:mm 提醒预览文本
   */
  function formatDisplay(d) {
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  /**
   * 解析常见中文自然语言时间表达（如「30分钟后」「明天下午3点半」「周五 17:00」「下周一 10点」）
   */
  function parseNaturalReminder(rawText, now = new Date()) {
    const text = String(rawText || '').trim();
    if (!text) return null;

    // 1) 相对时间：N分钟后 / N小时后 / N天后
    const rel = text.match(/(\d{1,3})\s*(分钟|分|小时|个小时|天)后/);
    if (rel) {
      const num = parseInt(rel[1], 10);
      if (num > 0) {
        const unit = rel[2];
        const ms = unit.includes('天')
          ? num * 86400 * 1000
          : unit.includes('小时')
          ? num * 3600 * 1000
          : num * 60 * 1000;
        const target = new Date(now.getTime() + ms);
        return { date: target, iso: target.toISOString(), matchedText: rel[0], displayText: formatDisplay(target) };
      }
    }

    // 2) 绝对日期/星期 + 可选时段与时间
    const abs = text.match(
      /(今天|明天|后天|大后天|下?周[一二三四五六日天]|下?星期[一二三四五六日天])\s*(早上|上午|中午|下午|傍晚|晚上)?\s*(?:(\d{1,2})\s*[:：]\s*(\d{1,2})|(\d{1,2})\s*点\s*(半|\d{1,2}\s*分?)?)?/
    );
    if (!abs) return null;

    const [, dayToken, period = '', colonH = '', colonM = '', dianH = '', dianTail = ''] = abs;
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

    if (dayToken === '明天') {
      base.setDate(base.getDate() + 1);
    } else if (dayToken === '后天') {
      base.setDate(base.getDate() + 2);
    } else if (dayToken === '大后天') {
      base.setDate(base.getDate() + 3);
    } else if (dayToken !== '今天') {
      const isNextWeek = dayToken.startsWith('下');
      const wdChar = dayToken[dayToken.length - 1];
      // JS getDay(): 0=周日, 1=周一 ... 6=周六
      const wdMap = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
      const targetWd = wdMap[wdChar] ?? 1;
      const curWd = now.getDay();
      let diff = (targetWd - curWd + 7) % 7;
      if (isNextWeek) {
        const daysToNextMon = ((1 - curWd + 7) % 7) || 7;
        const offsetFromMon = (targetWd - 1 + 7) % 7;
        diff = daysToNextMon + offsetFromMon;
      } else if (diff === 0 && !colonH && !dianH) {
        diff = 7;
      }
      base.setDate(base.getDate() + diff);
    }

    let hour = 9;
    let minute = 0;
    let hasExplicit = false;

    if (colonH) {
      const h = parseInt(colonH, 10);
      const m = parseInt(colonM, 10);
      if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        hour = h;
        minute = m;
        hasExplicit = true;
      }
    } else if (dianH) {
      const h = parseInt(dianH, 10);
      if (h >= 0 && h <= 23) {
        hour = h;
        if (dianTail === '半') {
          minute = 30;
        } else if (dianTail) {
          minute = Math.min(59, parseInt(dianTail.replace(/\D/g, ''), 10) || 0);
        }
        hasExplicit = true;
      }
    } else if (period) {
      const periodMap = { 早上: 9, 上午: 9, 中午: 12, 下午: 14, 傍晚: 18, 晚上: 20 };
      hour = periodMap[period] ?? 9;
    }

    if (hasExplicit && ['下午', '傍晚', '晚上'].includes(period) && hour >= 1 && hour <= 11) {
      hour += 12;
    } else if (hasExplicit && period === '中午' && hour >= 1 && hour <= 5) {
      hour += 12;
    }

    const target = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0);
    if (dayToken === '今天' && target.getTime() <= now.getTime()) return null;
    if ((dayToken.includes('周') || dayToken.includes('星期')) && !dayToken.startsWith('下') && target.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 7);
    }

    return { date: target, iso: target.toISOString(), matchedText: abs[0], displayText: formatDisplay(target) };
  }

  /**
   * 从多段文本中提取去重后的 http/https 链接列表
   */
  function extractUrls(texts) {
    const seen = new Set();
    const out = [];
    const regex = /https?:\/\/[^\s<>"'，。！？；、）】》]+/gi;
    for (const t of texts || []) {
      if (!t) continue;
      const matches = String(t).match(regex) || [];
      for (let raw of matches) {
        while (/[.,)]$/.test(raw)) raw = raw.slice(0, -1);
        if (!seen.has(raw)) {
          seen.add(raw);
          out.push(raw);
        }
      }
    }
    return out;
  }

  /**
   * 生成短链接展示文案（域名 + 截断路径）
   */
  function shortUrlLabel(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const path = u.pathname.replace(/^\/+|\/+$/g, '');
      if (!path) return u.host;
      return `${u.host}/${path.length > 18 ? `${path.slice(0, 18)}…` : path}`;
    } catch {
      return String(rawUrl || '').slice(0, 24);
    }
  }

  /**
   * Canvas 自动换行绘制文字并返回占用高度
   */
  function wrapCanvasText(ctx, text, x, y, maxW, lineH, maxLines = 12, draw = true) {
    const chars = Array.from(String(text || ''));
    const lines = [];
    let current = '';
    for (const ch of chars) {
      if (ch === '\n') {
        lines.push(current);
        current = '';
        continue;
      }
      const next = current + ch;
      if (ctx.measureText(next).width > maxW && current) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
    const clipped = lines.slice(0, maxLines);
    if (draw) {
      clipped.forEach((line, idx) => ctx.fillText(line, x, y + idx * lineH));
    }
    return clipped.length * lineH;
  }

  /**
   * 绘制圆角矩形路径
   */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  /**
   * 将单张便签渲染为 2x 高清木夹子分享图 PNG DataURL（自动跟随当前深浅色主题）
   */
  async function renderShareCardDataUrl(item, isLight, resolveUrlFn) {
    const cardW = 460;
    const pad = 34;
    const innerPad = 24;
    const contentW = cardW - innerPad * 2;
    const scale = 2;

    // 预加载便签内嵌图片（若有）
    let loadedImg = null;
    if (item.imagePath) {
      const src = typeof resolveUrlFn === 'function' ? resolveUrlFn(item.imagePath) : item.imagePath;
      loadedImg = await new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      });
    }

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d');
    mctx.font = '700 20px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    const titleH = wrapCanvasText(mctx, item.title || '无标题便签', 0, 0, contentW, 27, 4, false);
    mctx.font = '400 13.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    const bodyH = item.body ? wrapCanvasText(mctx, item.body, 0, 0, contentW, 20, 8, false) + 12 : 0;
    const imgH = loadedImg ? 172 : 0;
    const steps = item.checklist || [];
    const checklistH = steps.length > 0 ? 36 + steps.length * 26 + 14 : 0;
    const cardH = Math.max(210, 40 + titleH + bodyH + imgH + checklistH + 46);
    const totalW = cardW + pad * 2;
    const totalH = cardH + pad * 2 + 12;

    const canvas = document.createElement('canvas');
    canvas.width = totalW * scale;
    canvas.height = totalH * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // 柔和外背景渐变
    const bgGrad = ctx.createLinearGradient(0, 0, totalW, totalH);
    if (isLight) {
      bgGrad.addColorStop(0, '#f2ede0');
      bgGrad.addColorStop(1, '#e4dcc9');
    } else {
      bgGrad.addColorStop(0, '#141722');
      bgGrad.addColorStop(1, '#22283a');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, totalW, totalH);

    // 卡片本体
    const cardY = pad + 10;
    ctx.save();
    ctx.shadowColor = isLight ? 'rgba(0,0,0,0.16)' : 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    roundRect(ctx, pad, cardY, cardW, cardH, 18);
    ctx.fillStyle = isLight ? '#fffdf5' : '#252830';
    ctx.fill();
    ctx.restore();

    roundRect(ctx, pad, cardY, cardW, cardH, 18);
    ctx.strokeStyle = isLight ? 'rgba(173,143,92,0.38)' : 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 顶部木夹子（随优先级变色）
    const pinColors = {
      normal: ['#c79c6e', '#8f6942'],
      medium: ['#eb9938', '#ad661c'],
      urgent: ['#e34f4a', '#a12b29']
    }[item.priority || 'normal'] || ['#c79c6e', '#8f6942'];
    const pinX = pad + cardW / 2 - 9;
    const pinY = cardY - 14;
    const pinGrad = ctx.createLinearGradient(pinX, pinY, pinX + 18, pinY);
    pinGrad.addColorStop(0, pinColors[0]);
    pinGrad.addColorStop(1, pinColors[1]);
    roundRect(ctx, pinX, pinY, 18, 36, 3.5);
    ctx.fillStyle = pinGrad;
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.fillRect(pinX - 0.5, pinY + 15, 19, 3);

    const primaryTxt = isLight ? '#20232a' : '#f2f4f8';
    const secondaryTxt = isLight ? '#555964' : '#b2b9c7';
    const mutedTxt = isLight ? '#7c7d82' : 'rgba(255,255,255,0.45)';

    let cy = cardY + 34;
    ctx.textBaseline = 'top';
    ctx.fillStyle = primaryTxt;
    ctx.font = '700 20px "Segoe UI", "Microsoft YaHei UI", sans-serif';
    cy += wrapCanvasText(ctx, item.title || '无标题便签', pad + innerPad, cy, contentW, 27, 4, true);

    if (item.body) {
      cy += 10;
      ctx.fillStyle = secondaryTxt;
      ctx.font = '400 13.5px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      cy += wrapCanvasText(ctx, item.body, pad + innerPad, cy, contentW, 20, 8, true);
    }

    if (loadedImg) {
      cy += 12;
      ctx.save();
      roundRect(ctx, pad + innerPad, cy, contentW, 156, 10);
      ctx.clip();
      const ratio = Math.max(contentW / loadedImg.width, 156 / loadedImg.height);
      const dw = loadedImg.width * ratio;
      const dh = loadedImg.height * ratio;
      ctx.drawImage(loadedImg, pad + innerPad + (contentW - dw) / 2, cy + (156 - dh) / 2, dw, dh);
      ctx.restore();
      cy += 160;
    }

    if (steps.length > 0) {
      cy += 14;
      const boxH = 30 + steps.length * 26;
      roundRect(ctx, pad + innerPad, cy, contentW, boxH, 10);
      ctx.fillStyle = isLight ? 'rgba(0,0,0,0.04)' : 'rgba(255,255,255,0.05)';
      ctx.fill();

      ctx.fillStyle = mutedTxt;
      ctx.font = '600 11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
      ctx.fillText(`子步骤进度  ${item.checklistProgressText || ''}`, pad + innerPad + 12, cy + 9);

      steps.forEach((step, idx) => {
        const sy = cy + 31 + idx * 26;
        const inProg = step.progress > 0 && step.progress < 100;
        const symCol = step.isDone ? '#3dc270' : inProg ? '#eb9938' : mutedTxt;
        ctx.fillStyle = symCol;
        ctx.font = '400 13px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        ctx.fillText(step.isDone ? '●' : inProg ? '◐' : '○', pad + innerPad + 12, sy);

        ctx.fillStyle = step.isDone ? mutedTxt : primaryTxt;
        const text = step.text.length > 26 ? `${step.text.slice(0, 26)}…` : step.text;
        ctx.fillText(text, pad + innerPad + 30, sy);

        ctx.fillStyle = symCol;
        ctx.font = '600 11px Consolas, monospace';
        ctx.fillText(`${step.progress}%`, pad + cardW - innerPad - 42, sy + 1);
      });
    }

    // 底部时间与 ClipLine 极简角标
    const footerY = cardY + cardH - 24;
    ctx.fillStyle = mutedTxt;
    ctx.font = '400 11px Consolas, monospace';
    const timeText = item.completedFullTimeText ? `完成于 ${item.completedFullTimeText}` : `创建于 ${item.createdFullTimeText || ''}`;
    ctx.fillText(timeText, pad + innerPad, footerY);
    const priLabel = { normal: '普通', medium: '重要', urgent: '紧急' }[item.priority] || '普通';
    ctx.fillText(`ClipLine · ${priLabel}`, pad + cardW - innerPad - 102, footerY);

    return canvas.toDataURL('image/png');
  }

  window.ClipLineExtras = {
    parseNaturalReminder,
    extractUrls,
    shortUrlLabel,
    renderShareCardDataUrl
  };
})();
