/**
 * 交互卡片构建器
 * 支持卡片按钮回调 + @机器人文字回复 + 私聊文字回复
 */

function timestamp() {
  return new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
}

function buildStopCard({ requestId, sessionId, machineId, cwd, message, transcriptPath }) {
  const elements = [];

  const infoLines = [`**项目目录**: ${cwd}`, `**时间**: ${timestamp()}`];
  if (machineId) infoLines.push(`**机器**: ${machineId}`);
  if (sessionId) infoLines.push(`**会话ID**: ${sessionId}`);
  if (transcriptPath) infoLines.push(`**Transcript**: ${transcriptPath}`);
  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: infoLines.join('\n') }
  });

  if (message) {
    elements.push({ tag: 'hr' });
    elements.push({
      tag: 'div',
      text: { tag: 'lark_md', content: `**Claude 回复:**\n${message}` }
    });
  }

  elements.push({ tag: 'hr' });

  // 输入框 + 按钮
  elements.push({
    tag: 'action',
    actions: [
      {
        tag: 'input',
        name: 'user_input',
        placeholder: { tag: 'plain_text', content: '输入新指令...' },
        width: 'fill'
      }
    ]
  });
  elements.push({
    tag: 'action',
    actions: [
      {
        tag: 'button',
        text: { tag: 'plain_text', content: '📤 发送指令' },
        type: 'primary',
        value: { action: 'message', requestId }
      },
      {
        tag: 'button',
        text: { tag: 'plain_text', content: '🔚 结束会话' },
        type: 'default',
        value: { action: 'dismiss', requestId }
      }
    ]
  });

  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: '💬 也可 @机器人 或私聊发送指令' }
  });

  return JSON.stringify({
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: '✅ Claude Code 任务完成' },
      template: 'green'
    },
    elements
  });
}

function buildPermissionCard({ requestId, sessionId, machineId, cwd, title, message, notificationType }) {
  const elements = [];

  const infoLines = [`**项目目录**: ${cwd}`, `**时间**: ${timestamp()}`];
  if (machineId) infoLines.push(`**机器**: ${machineId}`);
  if (sessionId) infoLines.push(`**会话ID**: ${sessionId}`);
  if (notificationType) infoLines.push(`**通知类型**: ${notificationType}`);
  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: infoLines.join('\n') }
  });

  if (title) {
    elements.push({
      tag: 'div',
      text: { tag: 'lark_md', content: `**${title}**` }
    });
  }
  if (message) {
    elements.push({
      tag: 'div',
      text: { tag: 'lark_md', content: message }
    });
  }

  elements.push({ tag: 'hr' });

  // 允许/拒绝按钮
  elements.push({
    tag: 'action',
    actions: [
      {
        tag: 'button',
        text: { tag: 'plain_text', content: '✅ 允许' },
        type: 'primary',
        value: { action: 'allow', requestId }
      },
      {
        tag: 'button',
        text: { tag: 'plain_text', content: '❌ 拒绝' },
        type: 'danger',
        value: { action: 'deny', requestId }
      }
    ]
  });

  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: '📩 也可 @机器人 回复 "允许"/"拒绝"' }
  });

  return JSON.stringify({
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: '⚠️ Claude Code 需要确认' },
      template: 'yellow'
    },
    elements
  });
}

const CONFIRM_STATUS = {
  allow: { icon: '✅', label: '已允许' },
  allow_always: { icon: '🔁', label: '已允许并记住' },
  deny: { icon: '❌', label: '已拒绝' },
  deny_with_reason: { icon: '❌', label: '已拒绝' },
  message: { icon: '💬', label: '已回复' }
};

/**
 * 生成"已确认"的变暗卡片：标题栏换成灰色、按钮全部移除、底部加一条状态说明。
 * 用户在飞书点过按钮后调用，避免同一张卡被重复点。
 */
function buildConfirmedCard({ originalCard, action, content, operator, expired }) {
  const parsed = typeof originalCard === 'string' ? JSON.parse(originalCard) : originalCard;
  const st = CONFIRM_STATUS[action] || { icon: '✔️', label: '已处理' };
  const now = timestamp();

  const origTitle = parsed?.header?.title?.content || '';
  const subject = origTitle.includes('：') ? origTitle.split('：').slice(1).join('：') : '';

  // 请求已过期（hook 超时退出）→ 不能显示成"已确认"，否则会误导用户
  const icon = expired ? '⌛' : st.icon;
  const label = expired ? '已过期（当时没有在有效期内确认）' : st.label;
  const headerText = expired ? '已过期' : '已处理';

  if (parsed.header) {
    parsed.header.template = 'grey';
    parsed.header.title = {
      tag: 'plain_text',
      content: `${icon} ${headerText}${subject ? '：' + subject : ''}`
    };
  }

  parsed.elements = (parsed.elements || []).filter(e => e.tag !== 'action');
  parsed.elements.push({ tag: 'hr' });
  parsed.elements.push({
    tag: 'div',
    text: {
      tag: 'lark_md',
      content: `${icon} **${label}**${!expired && content ? `：${content}` : ''}\n` +
        `**操作人**: ${operator} | ${now}\n` +
        (expired
          ? '> 该请求等待确认已超时，请回到终端重新发起'
          : '> 该操作已确认，本卡片已变暗，无需再操作')
    }
  });

  return JSON.stringify(parsed);
}

function buildStatusUpdateCard({ originalCard, action, content, operator }) {
  const parsed = typeof originalCard === 'string' ? JSON.parse(originalCard) : originalCard;
  const now = timestamp();
  let statusText = '';
  if (action === 'message') {
    statusText = `💬 **已发送指令**: ${content}\n**操作人**: ${operator} | ${now}`;
  } else if (action === 'allow') {
    statusText = `✅ **已允许** by ${operator} | ${now}`;
  } else if (action === 'allow_always') {
    statusText = `🔁 **已允许并记住** by ${operator} | ${now}`;
  } else if (action === 'deny') {
    statusText = `❌ **已拒绝** by ${operator} | ${now}`;
  } else if (action === 'deny_with_reason') {
    statusText = `❌ **已拒绝**: ${content}\n**操作人**: ${operator} | ${now}`;
  } else {
    statusText = `🔚 **已结束会话** by ${operator} | ${now}`;
  }

  parsed.elements = parsed.elements.filter(e => e.tag !== 'action');
  parsed.elements.push({ tag: 'hr' });
  parsed.elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: statusText }
  });

  return JSON.stringify(parsed);
}

function buildSessionPickerCard({ sessions, originalText }) {
  const elements = [];
  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: `**待发送指令**: ${originalText}` }
  });
  elements.push({ tag: 'hr' });

  const buttons = sessions.map((s, i) => {
    const ago = Math.round((Date.now() - s.lastActivity) / 60000);
    const label = `[${i + 1}] ${s.machineId}:${s.sessionId.slice(0, 8)} (${s.cwd}) - ${ago}分钟前`;
    return {
      tag: 'button',
      text: { tag: 'plain_text', content: label },
      type: i === 0 ? 'primary' : 'default',
      value: { action: 'route', targetMachine: s.machineId, targetSession: s.sessionId }
    };
  });

  elements.push({ tag: 'action', actions: buttons });
  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: '💬 也可回复数字选择目标会话' }
  });

  return JSON.stringify({
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: '📋 选择目标会话' },
      template: 'blue'
    },
    elements
  });
}

const DESTINATION_LABEL = {
  session: '本次会话',
  projectSettings: '项目设置',
  localSettings: '本地设置',
  userSettings: '用户设置',
  cliArg: '启动参数'
};

const MODE_LABEL = {
  default: 'default（每次询问）',
  acceptEdits: 'acceptEdits（自动接受编辑）',
  bypassPermissions: 'bypassPermissions（跳过所有确认）',
  plan: 'plan（只规划不执行）',
  dontAsk: 'dontAsk（不询问，直接拒绝未预授权操作）'
};

/**
 * 把 tool_input 渲染成人能看懂的操作内容
 */
function describeToolInput(toolName, toolInput) {
  if (toolInput === undefined || toolInput === null) return '';
  if (typeof toolInput === 'string') {
    return '```\n' + toolInput + '\n```';
  }
  if (typeof toolInput !== 'object') return String(toolInput);

  const ti = toolInput;
  const parts = [];

  if (ti.command) {
    parts.push('```bash\n' + ti.command + '\n```');
  }
  if (ti.file_path) {
    parts.push('**文件**: `' + ti.file_path + '`');
  }
  if (ti.path) {
    parts.push('**路径**: `' + ti.path + '`');
  }
  if (ti.pattern) {
    parts.push('**匹配模式**: `' + ti.pattern + '`');
  }
  if (ti.url) {
    parts.push('**URL**: ' + ti.url);
  }
  if (ti.query) {
    parts.push('**查询**: ' + ti.query);
  }
  if (ti.description) {
    parts.push('**描述**: ' + ti.description);
  }

  const known = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description'];
  const extras = Object.keys(ti).filter(k => !known.includes(k));
  if (extras.length) {
    const rest = {};
    for (const k of extras) rest[k] = ti[k];
    parts.push('```json\n' + JSON.stringify(rest, null, 2) + '\n```');
  }

  if (!parts.length) {
    parts.push('```json\n' + JSON.stringify(ti, null, 2) + '\n```');
  }
  return parts.join('\n');
}

/**
 * 把 Claude Code 给出的 permission_suggestions 转成可点按钮
 * 只保留"允许"类建议（deny / remove 类的没有可回传价值）
 */
function describeSuggestions(suggestions) {
  if (!Array.isArray(suggestions)) return [];
  const out = [];
  for (const s of suggestions) {
    if (!s) continue;
    if (s.behavior === 'deny') continue;
    const dest = DESTINATION_LABEL[s.destination] || s.destination || '';
    let label = null;
    if (s.type === 'addRules' || s.type === 'replaceRules') {
      const rules = (s.rules || []).map(r => r.ruleContent || r.toolName).filter(Boolean);
      if (!rules.length) continue;
      label = `允许并记住(${dest}): ${rules.join(', ')}`;
    } else if (s.type === 'setMode') {
      label = `切换权限模式(${dest}): ${MODE_LABEL[s.mode] || s.mode}`;
    } else if (s.type === 'addDirectories') {
      const dirs = (s.directories || []).join(', ');
      if (!dirs) continue;
      label = `允许访问目录(${dest}): ${dirs}`;
    }
    if (label) out.push({ label, suggestion: s });
  }
  return out;
}

/**
 * 权限请求卡片：展示"实际要执行的操作" + "真实可选项"
 */
function buildPermissionRequestCard({
  requestId, sessionId, machineId, cwd, toolName, toolInput,
  permissionMode, suggestions
}) {
  const elements = [];

  const infoLines = [`**项目目录**: ${cwd}`, `**时间**: ${timestamp()}`];
  if (toolName) infoLines.push(`**工具**: \`${toolName}\``);
  if (permissionMode) infoLines.push(`**权限模式**: ${permissionMode}`);
  if (machineId) infoLines.push(`**机器**: ${machineId}`);
  if (sessionId) infoLines.push(`**会话ID**: ${sessionId}`);

  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: infoLines.join('\n') }
  });

  elements.push({ tag: 'hr' });
  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: '**待执行操作:**' }
  });
  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: describeToolInput(toolName, toolInput) || '(无参数)' }
  });

  elements.push({ tag: 'hr' });

  // 主要选项：允许一次 / 拒绝
  elements.push({
    tag: 'action',
    actions: [
      {
        tag: 'button',
        text: { tag: 'plain_text', content: '✅ 允许一次' },
        type: 'primary',
        value: { action: 'allow', requestId }
      },
      {
        tag: 'button',
        text: { tag: 'plain_text', content: '❌ 拒绝' },
        type: 'danger',
        value: { action: 'deny', requestId }
      }
    ]
  });

  // Claude Code 给出的"记住"类选项
  const options = describeSuggestions(suggestions).slice(0, 3);
  if (options.length) {
    elements.push({
      tag: 'action',
      actions: options.map(o => ({
        tag: 'button',
        text: { tag: 'plain_text', content: o.label },
        type: 'default',
        value: { action: 'allow_always', requestId, suggestion: o.suggestion }
      }))
    });
  }

  // 自定义回复：拒绝并把内容告诉 Claude
  elements.push({
    tag: 'action',
    actions: [
      {
        tag: 'input',
        name: 'user_input',
        placeholder: { tag: 'plain_text', content: '输入给 Claude 的说明 / 替代做法...' },
        width: 'fill'
      }
    ]
  });
  elements.push({
    tag: 'action',
    actions: [
      {
        tag: 'button',
        text: { tag: 'plain_text', content: '📤 拒绝并告知 Claude' },
        type: 'default',
        value: { action: 'deny_with_reason', requestId }
      }
    ]
  });

  elements.push({
    tag: 'div',
    text: { tag: 'lark_md', content: '💬 也可 @机器人 回复 "允许" / "拒绝" / 任意说明' }
  });

  return JSON.stringify({
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: `⚠️ 需要确认：${toolName || '工具调用'}` },
      template: 'yellow'
    },
    elements
  });
}

module.exports = {
  buildStopCard,
  buildPermissionCard,
  buildPermissionRequestCard,
  buildStatusUpdateCard,
  buildConfirmedCard,
  buildSessionPickerCard,
  describeToolInput,
  describeSuggestions
};
