# @local/dsh-ui-ex

DeepSeek Harness UI 强化套件：一个 bundle，多个可独立开关的功能。

## 功能

| 功能 id | 说明 | 文档 |
|---|---|---|
| `workspace-recency` | 侧栏工作区按「最近更新」排序（规则同会话列表），并支持右键置顶 | [docs/features/workspace-recency.md](../../docs/features/workspace-recency.md) |
| `open-in-dsh` | Windows 资源管理器右键「在 DeepSeek Harness 中打开」 | [docs/features/open-in-dsh.md](../../docs/features/open-in-dsh.md) |
| `open-in-new-window` | Windows 工作区或会话右键「在新窗口打开」 | [使用说明](../../docs/features/open-in-new-window.md) |

右键侧栏的工作区或未归档会话，也可以点行尾「⋯」，选择「在新窗口打开」。新窗口优先使用 Chrome，找不到时使用 Edge，并禁用浏览器账户同步与首次运行引导。它以本机所有者身份连接当前 DSH，每次开窗使用独立于日常浏览器、也不与其他副窗共享的浏览器配置目录。工作区进入新会话页，会话打开原记录。完全退出 DSH 后副窗将断开。

打开 **插件 → DSH 界面强化**，页面顶部直接显示每项功能的开关；保存后 Host 立即启动或停止对应模块，当前窗口立即卸载或挂载对应入口，其他窗口在下一次同步检查时更新。

## 安装

把**本目录**（`packages/dsh-ui-ex`）作为本地插件安装：

```text
plugin_manager(action: "install_bundle", target: "E:\\github\\dsh_ui_ex\\packages\\dsh-ui-ex")
```

或在 DSH 里 **设置 → 插件 → 添加本地插件** 选中本目录。

## 开关

功能开关由插件页的图形配置写入 Host 行配置（`config.features`，默认全开），也可以手改 YAML：

```yaml
config:
  features:
    workspace-recency: true
    open-in-dsh: true
    open-in-new-window: true
```

插件页通过 DSH 的配置编辑器保存改动，会正确处理覆盖层。用户手工在自己的 profile patch 里覆盖时，需要整块复制该行（覆盖层替换整个 `config`）。可以写成对象覆盖功能的默认参数，例如：

```yaml
features:
  workspace-recency: { enabled: true, reconcileSeconds: 30 }
  open-in-dsh: { enabled: true, autoInstall: false }
  open-in-new-window: true
```

## 开发

```powershell
npm install                 # 首次开发或 schema 依赖变更后执行
node scripts/build.mjs     # 生成 client.js 与 features.generated.js
node scripts/check.mjs     # 产物新鲜度 / 语法 / id 配对 / 路由 / patch / 图标
npm test                   # 新窗口、配置校验与热启停测试
node scripts/new-feature.mjs my-feature "我的功能" "My feature"
```

这份 `client.js` 是**生成物**，不要手改：改 `src/client/**` 后重新构建，再刷新页面。Host 代码改动后禁用再启用 `ui-ex` 插件行即可。

架构说明见 [docs/architecture.md](../../docs/architecture.md)，新增功能的流程见 [docs/adding-a-feature.md](../../docs/adding-a-feature.md)。

## 许可

[MIT](../../LICENSE)
