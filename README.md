# claude-code-hooks-feishu (改进版)

Claude Code ↔ 飞书双向交互插件的**改进版**：在官方 [claude-code-hooks-feishu](https://github.com/Tigerdwgth/claude-code-hooks-feishu) v4.0.0 基础上，修复了权限确认链路、IPC 目录漂移和卡片重复点击等一批问题。

> 上游项目：[Tigerdwgth/claude-code-hooks-feishu](https://github.com/Tigerdwgth/claude-code-hooks-feishu)（MIT）
> 本仓库基于其 npm 发布包 `claude-code-hooks-feishu@4.0.0` 改造，原始 README 见 [`docs/UPSTREAM_README.md`](docs/UPSTREAM_README.md)。

## 改进点

### 1. 权限确认改走 `PermissionRequest` 事件（新增 `hooks/permission.js`）

上游用 `Notification` 事件处理权限弹窗，只能拿到一句笼统提示，无法渲染真实工具与参数。这里新增 `hooks/permission.js`，注册在 Claude Code 的 `PermissionRequest` 事件上：

- 卡片里展示**真实工具名**、**真实入参**（Bash 命令、文件路径、URL 等）和 **Claude Code 自己算出的可选项**；
- 按钮区分「允许一次 / 允许并记住 / 拒绝 / 拒绝并告知 Claude / 切换权限模式」；
- 通过 `hookSpecificOutput.decision`（`behavior`: `allow` / `deny`）把选择**回传成 Claude Code 的 decision**，allow 可带 `updatedPermissions`（对应「允许并记住」），deny 可带 `message`（对应「拒绝并告知」）。

同时 `hooks/notify.js`、`hooks/interactive.js` 会跳过 `notification_type === 'permission_prompt'`，避免同一张卡重复发送、重复挂起。

### 2. 权限卡片点过即变暗（灰色 + 移除按钮）

用户在飞书点过按钮后，daemon 通过 `PATCH /open-apis/im/v1/messages/:message_id` 把原卡片改成灰色标题、移除所有按钮、追加状态行（操作人、时间、结果）。

- 新增 `lib/card-builder.js` 的 `buildConfirmedCard()`；
- 新增 `lib/feishu-app.js` 的 `updateAppCard()`（顺带把 `httpsPost` 抽成通用 `httpsRequest(method, ...)`）；
- 已过期（hook 超时退出）的请求显示「⌛ 已过期」而不是「已允许」，避免误导；
- 支持 `allow_always` / `deny_with_reason` 两种新动作的中文状态文案。

### 3. IPC 目录固定，daemon 与 hooks 不再漂移

上游 `lib/ipc.js` 用 `path.join(os.tmpdir(), 'claude-hooks-feishu')`，macOS 下 `TMPDIR`/沙箱会让 launchd 启动的 daemon 和 Claude Code 启动的 hook 落到不同目录，表现为**「飞书点了允许但 Claude Code 没反应」**。

- `DEFAULT_IPC_DIR` 硬编码为 `/tmp/claude-hooks-feishu`；
- `lib/session-registry.js` 的会话目录固定为 `/tmp/claude-hooks-feishu-sessions`，绕开 macOS 沙箱的 `EPERM`；
- 仍可用 `CLAUDE_HOOKS_FEISHU_IPC_DIR` 环境变量或 `config.json` 的 `ipcDir` 覆盖。

### 4. 请求文件生命周期更可靠

- 请求被消费后**改名**为 `done-<id>.json` 而不是删除，daemon 之后仍能查到 `messageId` / `cardContent` 用于变暗卡片（`done-` 文件不参与去重）；
- `resp-<id>.json` 不再删除，同一 `requestId` 的其它等待者也能读到结果；
- 新增 `pruneStaleRequests()`：清理超时残留的 `req-` / `resp-` / `done-` 文件（hook 被 Claude Code 杀掉时不会自己收尾）；
- 新增 `pruneDeadRequests()`：按 `pid` 清理进程已死的请求文件，避免僵尸请求挡住新卡片。

### 5. Webhook 自定义机器人不再发带按钮的卡

自定义机器人 webhook 不支持卡片交互回调，点击会报「该应用尚未配置卡片交互功能」。`hooks/guard.js` 改为用 `lib/feishu-webhook.js` 的 `buildCardPayload()` 发送**无按钮**的通知卡，并提示去私聊操作。

### 6. 安装器支持 `permission.js`

`bin/cli.js` 在复制 hooks 时带上 `permission.js`，并自动向 `~/.claude/settings.json` 的 `hooks.PermissionRequest` 写入对应条目（超时 1800s）。

## 安装

```bash
# 从 GitHub 安装
git clone https://github.com/66-demon/claude-code-hooks-feishu.git
cd claude-code-hooks-feishu
node bin/cli.js
```

交互式向导会自动完成全部配置（含 `~/.claude/settings.json`），无需手动改文件。

常用命令：

```bash
node bin/cli.js                # 安装 / 重新配置
node bin/cli.js --test         # 发送测试消息
node bin/cli.js --remove       # 卸载
node bin/cli.js --daemon start # 启动交互守护进程
node bin/cli.js --daemon stop  # 停止守护进程
node bin/cli.js --daemon status# 查看守护进程状态
```

配置文件位于 `~/.claude-hooks-feishu/config.json`（含 appSecret，**不在仓库中**，见 `.gitignore`）。

## 权限确认链路

```
Claude Code PermissionRequest
        ↓
hooks/permission.js  →  写 req-<id>.json（含真实工具/入参/可选项）
        ↓
发卡片到飞书 → 用户点按钮
        ↓
daemon 收到 card.action.trigger → 写 resp-<id>.json
        ↓
hooks/permission.js 轮询到 resp → 输出 hookSpecificOutput.decision
        ↓
daemon 用 PATCH 把原卡片变暗
```

## License

MIT。上游代码版权归 [Tigerdwgth](https://github.com/Tigerdwgth) 所有，本仓库的修改部分版权归 [66-demon](https://github.com/66-demon) 所有，详见 [LICENSE](LICENSE)。
