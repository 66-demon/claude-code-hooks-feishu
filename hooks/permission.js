#!/usr/bin/env node
/**
 * PermissionRequest hook
 *
 * Claude Code 在弹出权限确认框时触发本 hook，输入包含:
 *   tool_name / tool_input / tool_use_id / permission_suggestions
 *
 * 本 hook 把"实际要执行的操作"和"Claude Code 给出的真实可选项"发到飞书，
 * 等用户在飞书做出选择后，把选择通过 hookSpecificOutput.decision 回传给 Claude Code。
 *
 * 输出格式（官方协议）:
 *   { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: {...} } }
 */
const crypto = require('node:crypto');
const { loadConfig } = require('../lib/config');
const { buildPermissionRequestCard } = require('../lib/card-builder');
const { writeRequest, pollResponse, updateRequest, listPendingRequests } = require('../lib/ipc');
const { sendAppMessage } = require('../lib/feishu-app');
const { sendWebhook } = require('../lib/feishu-webhook');
const { getMachineId } = require('../lib/config');
const { registerSession } = require('../lib/session-registry');
const { isRunning } = require('../lib/daemon');

const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

function isProcessAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;

  let data = {};
  try { data = JSON.parse(input); } catch { process.exit(0); }

  const toolName = data.tool_name || '';
  const toolInput = data.tool_input;
  const sessionId = data.session_id || '';
  const cwd = data.cwd || process.cwd();
  const machineId = getMachineId();
  const permissionMode = data.permission_mode || '';
  const suggestions = data.permission_suggestions || [];

  registerSession({ machineId, sessionId, cwd, pid: process.pid });

  // 守护进程没在跑 → 交给 Claude Code 自己的终端交互框
  if (!isRunning()) {
    process.exit(0);
    return;
  }

  const config = loadConfig();
  const toolKey = JSON.stringify(toolInput === undefined ? null : toolInput);

  // 去重：同一会话里完全相同的操作已经有待确认请求 → 复用，不再重复发卡。
  // 只认"确实还有一个 hook 进程在等"的请求，否则残留的僵尸请求会挡住新卡片。
  const duplicate = listPendingRequests().find(r =>
    r.type === 'permission_request' &&
    r.sessionId === sessionId &&
    r.toolName === toolName &&
    r.toolKey === toolKey &&
    isProcessAlive(r.pid)
  );

  const requestId = duplicate ? duplicate.requestId : crypto.randomUUID();
  const isDuplicate = !!duplicate;

  const cardContent = buildPermissionRequestCard({
    requestId, sessionId, machineId, cwd,
    toolName, toolInput, permissionMode, suggestions
  });

  if (!isDuplicate) {
    writeRequest(requestId, {
      requestId,
      type: 'permission_request',
      machineId,
      sessionId,
      hookEvent: 'PermissionRequest',
      toolName,
      toolInput,
      toolKey,
      cardContent,
      pid: process.pid
    });
  }

  let sent = false;

  if (isDuplicate) {
    // 已经有卡片在等同一个操作，直接等它的结果，不再重复发卡
    sent = true;
  }

  if (!isDuplicate && config.app.enabled && config.app.appId) {
    try {
      const res = await sendAppMessage(
        config.app.appId, config.app.appSecret,
        config.app.receiverId,
        config.app.receiverType,
        cardContent
      );
      const msgId = res?.data?.message_id;
      if (msgId) updateRequest(requestId, { messageId: msgId });
      sent = true;
    } catch (e) {
      console.error('[permission] App send failed:', e.message);
    }
  }

  if (!isDuplicate && config.webhook.enabled && config.webhook.url) {
    try {
      const { buildCardPayload } = require('../lib/feishu-webhook');
      const payload = buildCardPayload({
        type: 'permission_request',
        cwd,
        fields: [
          { label: '工具', value: toolName },
          { label: '操作', value: JSON.stringify(toolInput || {}) },
          { label: '说明', value: '请点击 App 机器人卡片上的按钮进行选择' }
        ]
      });
      await sendWebhook(config.webhook.url, payload, config.webhook.secret);
      sent = true;
    } catch (e) {
      console.error('[permission] Webhook send failed:', e.message);
    }
  }

  // 消息没送出去 → 回退到 Claude Code 自己的确认框
  if (!sent) {
    process.exit(0);
    return;
  }

  const timeoutMs = Number(config.permissionTimeoutMs) > 0
    ? Number(config.permissionTimeoutMs)
    : DEFAULT_TIMEOUT_MS;

  const response = await pollResponse(requestId, { timeoutMs, intervalMs: 500 });

  // 超时 / 无响应 → 不做决策，交给 Claude Code 自己的确认框
  if (!response) {
    // 标记为过期：用户后来在飞书点这张卡时，不会被误显示成"已处理"
    try { updateRequest(requestId, { expired: true }); } catch {}
    process.exit(0);
    return;
  }

  const behavior = response.behavior || (response.action === 'allow' ? 'allow' : 'deny');

  let decision;
  if (behavior === 'allow') {
    decision = { behavior: 'allow' };
    if (response.updatedInput) decision.updatedInput = response.updatedInput;
    if (response.suggestion) decision.updatedPermissions = [response.suggestion];
  } else {
    decision = {
      behavior: 'deny',
      message: response.message || '用户通过飞书拒绝了此操作'
    };
  }

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision
    }
  }));
  process.exit(0);
}

module.exports = { main };

if (require.main === module) {
  main().catch((e) => {
    console.error('[permission]', e.message);
    process.exit(0);
  });
}
