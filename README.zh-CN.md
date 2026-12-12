# dsh-prompt-rewrite · 输入框提示词改写

[English](./README.md) · [中文](./README.zh-CN.md)

发送前把草稿一键**改写为结构化提示词**：流式显示改写结果，可预览、可撤销，使用当前输入框选中的模型。

## 快速开始

```sh
dsh plugin --profile web add dsh-prompt-rewrite
```

重启 Harness（或刷新 Web 界面）。输入框发送按钮旁会出现 ✨ **优化提示词** 控件。桌面版可在 **设置 → 插件市场** 中安装。

## 功能

- **一键改写**：把口语化草稿变成清晰的纯文本、分段、或「角色·任务·目标」结构。
- **流式预览**：改写结果实时出现在输入框上方的面板里。
- **使用 / 撤销 / 复制 / 关闭**：点「使用」才会替换草稿，其余动作都不改内容；正在发送消息时「使用」会等待。
- **结果先校验**：不符合所选形态（缺小节、内容过短、纯文本里出现标题、缺少三行标签）会自动带上问题说明重试一次；仍不合格也会如实展示，而不是藏起来。
- **不会给半截提示词**：触到输出上限会先自动扩容一次，仍然不够则报错，而不是把截断的结果交给你点「使用」。
- **不会静默截断**：草稿超过 6000 字符会被拒绝并提示，不会只改写前半段再替换整个草稿。
- **用当前输入框的模型**：优先使用你在模型选择器里选的下一个模型；该模型已下线时回落到本会话上次使用的模型，再回落到配置文件默认值。面板会显示真正作答的模型。
- **有界**：整次改写（含重试）共用一个 90 秒截止时间，可用 `Config.timeoutMs` 调整；同一会话的第二次改写会取代第一次；关闭页面会中止模型调用。
- **不写入会话日志**：改写过程不污染会话记录。
- 复用 [`oss-prompt-optimizer`](https://www.npmjs.com/package/oss-prompt-optimizer) 作为改写引擎。

### 提示词形态

在 **设置 → 通用 → 提示词形态** 中选择：纯文本（默认）、分段（角色 / 任务 / 背景 / 格式）、角色·任务·目标。该行始终提供 **配置文件默认** 选项，用来清除当前浏览器的覆盖值。配置文件可以给所有人设默认值：

```yaml
- id: prompt-optimizer
  name: 'dsh-prompt-rewrite'
  config:
    outputStyle: sections
    timeoutMs: 120000
```

### 注意事项

草稿里的引用芯片（`@文件`）与引用块在应用改写后会变成纯文本；面板会提示有多少个引用芯片受影响。改写会真实调用模型并可能产生费用。

## 命名说明

本插件以 `dsh-prompt-rewrite` 发布：npm 上 `dsh-prompt-optimizer` 这个名字属于另一位作者，两者无关。旧名 `@stijnus/dsh-prompt-optimizer` 已标记弃用并指向本包。

## 要求

DeepSeek Harness `>=0.2.1-rc.3 <0.3.0-0`，Node `>=22`，Web profile（桌面版或 Web 界面）

## 相关链接

- 英文说明（完整细节）：[README.md](./README.md)
- npm：<https://www.npmjs.com/package/dsh-prompt-rewrite>
- 更新记录：[CHANGELOG.md](./CHANGELOG.md)

<sub>同系列插件：[情绪板](https://github.com/Stijnus/dsh-moodboard) · [输入补全](https://github.com/Stijnus/dsh-composer-predictions) · [移动到工作区](https://github.com/Stijnus/dsh-move-to-workspace) · [工作区状态](https://github.com/Stijnus/dsh-workspace-status) · [提示词改写](https://github.com/Stijnus/dsh-prompt-rewrite)</sub>

<sub>⭐ 如果它帮你省了一步，点个 star 能让更多 DSH 用户发现它。</sub>
