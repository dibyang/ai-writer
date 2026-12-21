# ai-writer 0.14.0

要把现成场次做成离线分镜，可先说“只把这一场拆成镜头，保留原话和动作顺序”。用 `node bin/ai-writer.mjs drama example` 找《末班信》样例及[制作手册](docs/short-drama.md)。只写小说、分集纲或剧本时照常使用。

面向Codex的中文创作工具，支持小说、剧本、历史散文、散文与一般非虚构。作品保存在本地，支持长篇分卷、跨会话恢复、设定版本、保护修订、意见闭环和草稿导出。

## 开始使用

本版在 Windows Node.js 20 和 24 上验证。需要Codex和Node.js 20或更高版本，无须安装npm依赖。解压到新目录，在Codex中打开本目录，先运行：

```powershell
node bin/ai-writer.mjs doctor
```

然后直接说：

> 创建小说 works/雨夜来信，计划十二章、两卷。先确定定位、人物和全书骨架，只细化近期前三章；本轮只试写第一章，完成审查、登记和检查后暂停。

[快速入门](docs/quickstart.md)介绍完整第一章流程，[使用手册](docs/user-guide.md)提供日常任务入口。长篇见[长篇流程](docs/long-form.md)，版本与修订见[专项手册](docs/revision-and-sources.md)，更新旧作品见[工具更新](docs/tool-updates.md)。

## 短剧离线制作计划

从现有小说的授权章节或已有剧本取材，按原场核对和拆镜。执行 `node bin/ai-writer.mjs drama example` 获取手册与原样例。可在作品外导出计划、查看逐镜复核、对照修订并重开。尚未拍摄、试读和采用的内容保留待核状态。

用 `drama check` 定位追问错引、缺失重播和同一录音错词。只审稿时到此为止。需要修订时先用 `drama repair` 预览，恢复录音须提供可信的同场完整前版。确认后加 `--out`，重检通过才写入独立新目录。详见[《六张票》演练](docs/short-drama.md)。工具只检查文字计划，不生成媒体，成片需另行观审。

## 日常写作与材料

[只读材料准备](docs/material-view.md)可将上下文与登记模板合并返回。创作、修订、导入和保存沿用原有流程，保留授权、来源校验和中断恢复。

自动备份和自动升级准备保持关闭；协调器实验不随本包交付，也不是使用普通写作功能的前提。更新仍按[工具更新手册](docs/tool-updates.md)执行；不要把只读材料当作备份。验证范围见[发行说明](RELEASE_NOTES.md)。

## 版本与更新

本包资源配置为`apache-2.0-v1`；`build-manifest.json`记录受管内容ID，`RELEASE-MANIFEST.json`记录包内文件哈希。沿用现有状态和受管资源协议，兼容完整0.7–0.14来源。更新已有作品前先备份、比较构建、生成更新计划，保留作者规则与定制；不要覆盖作品目录。根技能和手册可能保留旧版或作者定制，更新后的doctor/help会指向当前包内资源。

[发行说明](RELEASE_NOTES.md)和[更新记录](CHANGELOG.md)介绍能力与边界。历史正式版v0.8.0保留，历史内部同号候选及0.8.1另有独立内容身份。机械检查不代替实读、真人阅读或作者定稿；导出仍为草稿。

## 反馈与许可

普通问题见[反馈指南](docs/bug-reporting.md)，贡献见[CONTRIBUTING.md](CONTRIBUTING.md)，安全问题见[SECURITY.md](SECURITY.md)。不要在公开反馈中上传正文、作者私有规则或令牌。

自有部分采用[Apache License 2.0](LICENSE.md)，版权及第三方范围见[NOTICE](NOTICE)和[来源说明](docs/attribution.md)。工具许可与作者作品权利分别处理。

本包包含运行代码、七项技能、内置引擎、手册和回归测试，不包含用户作品、验收作品及本机配置。源码及完整历史验证记录见[项目仓库](https://github.com/dibyang/ai-writer)。

## 长篇升级检查

升级时 doctor、status 和讨论上下文各限 180 秒，帮助检查各限 60 秒。终端每约 15 秒显示当前阶段。重定向时默认关闭，可设置 AI_WRITER_UPGRADE_PROGRESS=1 启用 stderr 提示，设为 0 可关闭。需要解析错误 JSON 时请关闭提示。超时后先核对工具事务和原稿，再决定恢复或重新生成计划。
