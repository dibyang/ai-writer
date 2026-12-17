---
name: writer-project
description: 在 Codex 中初始化或恢复作品，组织小说、剧本、历史散文和非虚构创作文件及续写状态。用于开始新作品、续写和迁移写作项目。
---

# 作品工作区

先确定作品目录和文体：novel 小说、screenplay 剧本、history 历史散文、essay 散文与非虚构。题材、受众、篇幅和声音以作者要求为准；只问会改变方向的缺项。讨论任务不强制新建作品或写正文。

短剧分镜、首帧说明、制作卡、离线制作计划和已有场次的排戏、拍法复核、抢话时点核对，按需进入 writer-screenplay 的制作指引。短剧配音改版核对、剪辑交接和整集复审也走该指引，只做文字核对。只交付作者选定的部分。仍写小说、只要分集纲或纯剧本就停在原任务。制作计划独立于正文、登记、修订和采用，保存另看授权。

## 两条小说入口

先用作者原话里的交付物和动词定本轮停点。已有点子、要开书或首章细纲时，走 writer-novel 的「开书到首章」。已有正文、设定笔记或残章时，走「旧稿接手」。仅查人物、伏笔或前后冲突，按指定范围只读审查。

仅提到手里有正文或笔记，仍未选择整理、审查或续写。先问本轮想要哪一种交付，可在同一句请作者贴出相关材料。若笔记和正文冲突，而且会改变下一章人物的选择，先给出处和两种接法，请作者作一个选择，暂缓正文。

“先整理”“先给纲”“别写正文”直接交付对应材料，不追问题材、平台等当前不影响结果的信息。有明确纲和试写范围就接到原写作流程；缺少正文授权只做准备，下游登记仍按现行授权与来源检查执行。

### 旧稿接手

先实读给定范围并返回接手小结：逐份列完整章、残稿和笔记；指明已发生事件、角色当前所知、读者获知、未收线索和矛盾出处。区分正文观察、作者笔记和推断。无证据写待核，不补真相、不把残稿算作完整章。仅整理时不冻结、不导入、不续写，可直接回复小结。只有矛盾影响眼前的选择或写作范围不可确定，才问一个聚焦问题。

已有工作区先用 `status --view task` 识别当前授权、未登记稿和漂移。获准建立旧稿基线后，仅将明确完整且排序确定的章节交给现有导入流程。续写前用实际原文与 `task materials` 核对信息接续，按既有预览和登记流程保存。残稿原样保留，只有明确授权接写或采用时才处理。

## 入口与新作品

在主项目使用 `node bin/ai-writer.mjs`；作品随附入口为 `node .writer/tool/bin/ai-writer.mjs`。首次使用优先从主项目会话提供完整作品路径。独立目录遇 helper 启动失败时返回主项目入口，不改全局安全设置。各命令支持 `--help`；手册在 docs/。

`init --path 新目录 --kind 文体 --title 标题` 不覆盖旧目录。0.7 新作品默认 state schema 6，使用 changes 差量登记，初始仅允许讨论和规划，不授权正文。历史 schema 1–5 保持原协议；不能为使用新能力自动迁移或更新实际旧作。

小说先组织定位、人物/声音、故事承诺、全书骨架、近期卷目标和未决选择，再细化近期 2–3 章。远期允许保留骨架；作者可授权有限试写并指定复盘点。初始化的说明文本不是已完成设定，文件存在不是作者已采纳。

## 当前任务、授权与作者决定

1. 新会话先 `status`，读 governance、next、stale_units/changed_sources、draft_inventory、impact_pending 与 revisions；有事务中断先分辨类型：修订用revision list/recover，工具更新用外部入口tool updates/recover。next_unit 只是登记顺序；当前任务和作者本轮范围决定实际行动。作者暂停正文讨论总纲时，不能因 next_unit=7 或已有六章而写第七章。
2. schema 3及以上 用 `workflow show/set` 登记 stage、task、allowed_actions、有限 draft_range/revise_range、stop_conditions 和 planning。自然语言是实际授权来源，代理据真实原话准备输入；不为通过门禁自行扩大范围。stage=trial 时有有限范围和复盘条件。规划阶段可有明确修订范围，新正文仍不允许。
3. `context --purpose discussion` 不需要下一章细纲，恢复任务和当前/未决选择；有漂移时仅作诊断，不视为有效续写来源。draft/revision 用正式细纲和来源校验；无授权时不写聊天正文或正文文件，也不只绕过 record。
4. 重要作者选择用 `decision set` 的稳定 ID、topic、candidate/confirmed/withdrawn、adopted_items/excluded_items/unresolved_items 登记；`decision current` 取当前视图，list 查历史。宗门方向和技艺路线被选，不代表经名、作息数字或首件法器也被选。小盾仍候选就如实保留；未来计划不进事实 ledger。
5. workflow/decision 输入需 expected_revision、唯一 operation_id 和 author_evidence。把实际原话及本地出处保留为 UTF-8 来源，用真实 SHA256、quote、locator、recorded_by 绑定；没有消息 ID 就不编造。工具冻结的是这份证据，不自动认证作者或理解采纳语义。具体 JSON 见 docs/workflow.md。

## 单元写作与登记

小说/剧本的人物、关系与跨章/场/集状态任务按需读[人物、关系及状态接续](references/character-dynamics.md)。以角色卡保存倾向，以既有 characters/timeline/ledger 保存实际变化；写前核对 context 的召回范围，写后核实关键状态能进入下一单元。

涉及信息投放、情绪余波、场景功能或人物能力资源时，按需读[信息、情绪、场景及能力边界](references/narrative-causality.md)。复用计划与同一份状态登记，核对“谁如何知道、发生后怎样影响选择、场景提供什么、当时能否做到”，不新增事实权威或自动迁移现有作品。

1. 小说按章、剧本按场/集、历史散文按章、散文按篇；先读对应 writer 技能。
2. `plan --input` 保存 unit/title/goal/change/beats，可带 cast/setting_refs/research_refs/forbidden。路径用作品内正斜杠相对路径。需要的大纲、角色卡与规则显式列入引用；默认 context 不自动整读全书大纲。
3. `context --unit N` 读取设定、当前状态、最近摘要、前章结尾和研究；召回摘要不能代替相关旧原文。预算超限按相关性拆分或显式扩容，不静默截断。
4. 动笔前 `record-template --unit N` 保存真实来源哈希与当前 revision。采用返回的 draft（与 context.draft_path 一致）：长篇默认 `正文/卷ID-卷名/章号-标题.md`，按需创建父目录。分段合章省略 draft 使用同一默认路径；自定新路径或旧稿修订时显式传 --draft，并在合章/登记中保持一致。旧正文不因卷名或工具更新自动搬迁。schema 1 填完整 snapshot；schema 2及以上 填 changes，未变项保留。模板空摘要不能登记。
5. 在授权范围写正文，逐段自检并修复授权内高置信问题，再填实际 summary/changes 或 snapshot，先 record-preview 查看缺项和实际差量，再用 record 登记；预览不修改状态，也不自动重填过期哈希。来源改变需实读核查，不能写后刷新哈希绕过校验。check 只证明机械范围，不能称文学通过、作者定稿或真人盲读。
6. 完成范围或达到试写末章后复盘；已有明确连续写作范围时不逐章重复询问。无须修改的表达允许保留。

schema5及以上独立区回退后用 revision replay-input 恢复原summary/changes和本次来源哈希。它是待核草案：实读新正文、旧证据和下游后填写replay_review报告及六项checked_fields，不把自动填入当无变化结论。可用--out .writer/drafts/名称.json保存新可读入口，不覆盖旧输入；细节见docs/review-and-registration.md。

## 恢复、修订与兼容边界

- 未登记正文可能是新稿、修订留稿或归档，先核对用途，不自动删、覆盖、合并。正文与来源漂移一起核查最早影响点。 schema 4及以上 若主稿已被锁外编辑，先核实并按真实授权 adopt_existing_changes 建立保守修订，分别保留现有字节和原追踪；不追认旧输入或修改期望哈希，详见专项手册。
- schema 4及以上 的旧章修改先登记覆盖最早影响章至原末章的 revise_range，再 revision begin；在返回的独立 workspace 实读、rewind、修改和逐章重登，写命令带 --revision-token。完整尾段连读并 review 后，回主作品 prepare/commit。主稿保留到事务提交，候选临时 revision 不直接覆盖主 revision；schema 3 保留原回退兼容。不足的授权不能自行扩大。
- 设定先固定真实旧字节，source impact 后实读旧输入、候选及相关原文；只影响未来才按章 publish。历史变化先 stage 持久阻断，在独立区发布、重登、复核后一次提交。默认设定、细纲、卷纲和事实卡共用版本解析；不能追认不匹配旧哈希的字节，不能把未来标签当作无影响证明。复杂步骤读 docs/revision-and-sources.md。
- 跨会话 revision list/resume 恢复 ID/令牌和原基线；并行候选须显式声明。主稿或工具变化时保留双方并另建新基线，不自动合并或刷新旧基线。事务未完成时先显式 recover，第三方字节三方保留；不按超时/PID 自动抢锁。令牌遗失仅明确授权 transfer，备份和候选不自动清理。
- 旧 1/2 需明确治理迁移至 3，再 protection preview/enable 至 4；备份并核事实等价。旧 0.4 会拒绝 4；意见闭环另须 review-workflow preview/enable 显式从4到5，旧0.5拒绝5，必须用新主项目入口；工具更新另行从外部0.7入口显式tool enable至6并重新plan，旧0.6拒绝6；不能自动迁移真实旧作或手改版本号降级。
- `tool identify/compare/update-plan` 只读核构建、完整本地来源、根定制及阻断；更新任务授权内由Codex准备当前revision、稳定operation_id、包/计划指纹和真实作者依据，从被替换包之外执行tool update。完整资源装入.writer/tool，根AGENTS/技能/手册默认保留，新help指向包内手册；不要覆盖作者定制。代次变化要重启，pending先明确恢复，第三方字节保留，不能只换CLI或按版本号覆盖。备份不自动清理，详细输入和启用撤销边界见docs/tool-updates.md。
- export 仅导出已登记稿到新目录；核对 included_units、excluded_drafts 和 warnings，导出仍是草稿，不自动上传或发布。

## 长篇与自有旧稿

长篇分卷、跨卷、复杂线索或旧稿导入时读 [references/long-form.md](references/long-form.md) 和 docs/long-form.md。schema 3及以上 自带差量登记，明确新长篇可init --mode long，旧作品先long-enable-preview，再按实际授权long-enable显式启用分卷契约，保持原 schema。schema 1 的 long-enable 备份迁移为 schema 2。

volume 建分卷契约，outline 取切片，recall 定位后实读，review 绑定实际滚动连读。自有旧稿用 import-index/import-next/import-status 冻结和逐章阅读登记，未读范围不宣称已分析。原文件只移动时 import-relink 要求新位置内容完全同哈希，不手改冻结清单和状态；内容改变走正式修订。
