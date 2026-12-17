# 短剧离线计划

已有一场戏，可以直接说“把这场拆镜，按原话原序，先给我看，不保存”。只要一张卡或一句表演建议就停在那里。需要保存时，另指定作品外的新目录。工具只检查你交给它的文字计划，没有拍摄、试音、媒体生成、付费、后台任务或自动采用。

## 配音换了一版，整集还接得上吗？

可以只给一段台词，也可以让助手比对两版剪辑说明。只需试声音就停在这段，不用补整集资料。审整集时提供本次要求、原场、上次完整版本和待审版，手里只有文字就标明范围。

> 这次只审，不改稿。对照原场和前版，指出待审版哪一镜还能听见反驳，哪一镜兑现了重播。把配音变化、片头片尾和集间承接分开说。找不到依据的地方标出来。

打开[分集、拆镜、剪辑交接和修后复审核对单](../.agents/skills/writer-screenplay/references/episode-review.md)。里面有可复制的分项记录和《六张票》合成对照。交接时可以只用下面四行。

- **分集**　上集留下什么，本集谁在争取什么，哪条证据改变了谁的选择，代价是什么。
- **拆镜**　原场位置、镜号、可见动作、可闻原话、谁能感知。专查追问的铺垫与要求重播后的声音和反应。
- **剪辑**　前版和待审版的镜号、时间码及片头／正片／片尾差异。先找消失的冲突和包装，再提恢复方向。
- **复审**　哪一版、查了多大范围、依据在哪、哪里看不清或听不准。修后整集需要重新检查。只看改动处仍算抽查。

单场导出的 `review.md` 提供检查提示。计划中的帧号从本场开始。交给剪辑时另记整集偏移，不把单场区间直接当成成片时间码。工具不解码音视频，不会根据嘴动、声压或提示数量给成片打分。外部全检、人工观审、真人复述和作者决定都要有各自的版本依据。

### 用《六张票》核对首次播放和重播

下面只读[六镜合成计划](../.agents/skills/writer-screenplay/references/six-tickets.json)，用当前工具的手册定位配套材料。已建作品把第一行换成 `$cli = '.writer/tool/bin/ai-writer.mjs'`。先听见“六张票”，才有“六个人”的反驳。第二次播放才让放映员做出选择。对照单里有故意删掉这两处的配音试验版。

```powershell
$cli = 'bin/ai-writer.mjs'
$sample = node $cli drama example | ConvertFrom-Json
$root = Split-Path -Parent (Split-Path -Parent $sample.guide)
$inputPlan = Join-Path $root '.agents/skills/writer-screenplay/references/six-tickets.json'
node $cli drama check --input $inputPlan
```

## 查错与独立修订

只查问题时用 `check`。有同场完整前版就加 `--previous`，以便看哪些对白没有在同镜保留、包装说明是否变化。单场计划没有整集片头片尾的实测数据，须另查整集交接表。

| 报告 | 如何处理 |
|---|---|
| `dialogue` | 列出能在计划内核实的数量对应和重播发声窗，空列表表示没有识别出这些对应关系 |
| `errors` | 阻止导出。先看镜号、依据镜号、字段、原值和原因，再回到对白或原文核对 |
| `review` | 同音异量词、多个数字、未听清、说谎或试探、明确拒绝或播放失败、留白、节选与不同录音等需人工复核。切勿为了消除提示编造理由 |
| `impact` | 携前版时对照 `lost_speech` 的旧镜号、说话人和帧窗，确认改词、移位或删减。再看 `packaging_changed`、删镜、时长和衔接 |
| `repair` | 核对待修稿指纹、依据、改前改后、是否已重检及是否写出。只有 `written: true` 和新目录才表示修订副本已交付 |

以下三类明确冲突会阻止 `export`。同一旧版重新打开也按当前规则检查。旧交付仍可读，旧判断不代替本次结果。

- `QUOTE_QUANTITY_MISMATCH`　当面引用“您刚说八张”，紧邻的对方原话只说“六张票”。数量唯一、量词和对象相符时，只试改这一处数字。没找到明确原话时，列出疑点，不能从之后的对白或场次要求倒推。
- `REPLAY_MISSING`　有明确首播和现场重播请求，却没有计划中的第二次发声。仅按键或在音效栏写“第二次”不够。缺词或缺时点时由作者核对，不能凭首播时长自行排第二遍。
- `REPLAY_CONTENT_MISMATCH`　同一录音、同一说话人，重播对白变了。先确认录音编号、是否剪辑或有人做过手脚。只有首播和前版重播原词完全相同、本版重播仅词不同，才能按前版恢复。

修订前确认作者授权。明确有意图时，把依据写在对应 `cue.direction`、镜头 `performance` 或 `notes`。全场备注宜点名镜号。工具识别有限的中文表达，可能漏查或误判。对已有批注、声音缺失或剧情歧义，由作者给依据后再审。不要把新增台词、自动改词或补录决定写回小说和剧本。

### 亲手跑一遍合成反例

沿用上面的 `$cli` 和 `$inputPlan`。本例只在临时目录写合成稿和独立交付。前版必须是完整的 `export` 目录，文件内容、版本、镜号和对应指纹都要能核对。请只选自己确认过的前版，校验和不能证明作者认可。

```powershell
$demo = Join-Path ([IO.Path]::GetTempPath()) ('drama-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $demo | Out-Null
$base = Join-Path $demo '前版'
$copy = Join-Path $demo '待核.json'
$next = Join-Path $demo '独立修订'
node $cli drama export --input $inputPlan --out $base
$plan = Get-Content -Raw -Encoding UTF8 -LiteralPath $inputPlan | ConvertFrom-Json
$plan.shots[2].cues[0].text = '您刚说八张，怎么不放？'
$plan.shots[4].cues = @()
$plan | ConvertTo-Json -Depth 32 | Set-Content -Encoding UTF8 -LiteralPath $copy
node $cli drama check --input $copy --previous $base
node $cli drama repair --input $copy
node $cli drama repair --input $copy --previous $base
node $cli drama repair --input $copy --previous $base --out $next
node $cli drama resume --input $next
```

前两次检查待核稿预期退出 1。先定位 A3、A5，再看到仅改数字仍缺重播。带前版试修后预期退出 0，不写文件。确认差异再加 `--out`。目标须是作品和原交付以外的全新目录，父目录须存在。无可改项时不产生副本。绑定过原文的计划在试修、保存和重开时都带同一 `--source` 或 `--project`。

前版若被改动、换了作品或场次、首播或帧窗变化、来源锚冲突，停下核实。修订在内存中完成后，整份计划重跑结构、来源和对白检查。仍有错误就不写入，按 `errors` 补依据后重试。已修好的计划即使指纹回到旧值，也另建版本，旧意见仅作历史。打开新目录的 `review.md`，比对修订记录，再安排最终成片的整集复审。离线结果始终是 `plan_only`，三项 `checks` 保持 `untested`。

## 只要一张卡或一句短评

**给选角的人。** 可以说“只给我这位修伞人的定妆定声卡，先看文字”。例如，原稿写她穿墨绿罩衫，作者选定了低马尾，声音还没定。卡里可以写成下面这样。

> 罩衫沿用原稿的墨绿色，头发按已选方案在后颈扎低。声音可试轻声短句，报价时把数目说清楚。还缺妆照和声样。

只选了发型，就别顺带确定上次提案里的口音。临时改动要说清从哪一场开始、在哪一场结束。只问一个细节时可以直接用一句话回答。文字卡不会自动改动人物档案。

**给剪辑的人。** 可以说“这场放在集尾，只说已经回答了什么、还有什么不知道”。原场里林禾先叫住周师傅，再说明又来了一封信，周师傅听完才停步。暂缓锁门已有交代，谁投的信仍不知道。若作者改成第一句后就停步，第二句成为后补的解释。没有给出先后的地方，短评也不替导演定时点。

转成计划前核对纸面帧号的写法。若从 0 开始且首尾都计入，纸面第 0 到 15 帧共 16 帧，对应计划区间 `[0,16)`。已经按含起不含止记录的时间表直接沿用。

## 用《末班信》走一遍

从工具目录运行下面的 PowerShell 命令。已创建的独立作品在作品根把第一行改为 `$cli = '.writer/tool/bin/ai-writer.mjs'`。使用 Node.js 20 或更高版本，无需安装依赖。查看[原场](../examples/short-drama/01-directing.md)、[原样例](../examples/short-drama/pilot.json)和[创作指引](../.agents/skills/writer-screenplay/references/short-drama.md)。

```powershell
$cli = 'bin/ai-writer.mjs'
$sample = node $cli drama example | ConvertFrom-Json
node $cli drama check --input $sample.file
$out = Join-Path $env:TEMP ('末班信-' + [guid]::NewGuid())
node $cli drama export --input $sample.file --out $out
node $cli drama resume --input $out
```

重点看 `errors` 的结构与对白错误、`review` 的人工问题、`missing` 的待补资料。样例 24 fps、360 帧，三镜为 [0,120)、[120,204)、[204,360)。末镜首句从全局 248 帧开始，在本镜内是第 44 帧起点。把副本第二镜起点单独改成 119 或 121 再检查，可分别看见一帧重叠或缺口。样例保留来源指纹为空、四项原始缺口和三个未测试状态。检查会另列缺口，不替作者确认。

导出只建一个新目录，父目录须已存在。打开 `plan.md` 看场次与分镜，`review.md` 看逐项复核。保留同源的 `plan.json` 和版本清单 `revision.json`，不要编辑这四份文件。下一轮复制 JSON 到作品外的草稿，修改草稿后带 `--previous` 对照。中途停止可重开上一完整目录，勿把临时目录当成完成版本。校验值用来发现内容变化，不证明填报人身份。

## 《末班信》试读示范

周师傅想锁门。蓝信封打断林禾取钥匙的动作，她先制止再说明来信，周停步。按原场呈现，末句结束后才停步。若批注明确允许句间停，就遵从批注。周在门外只凭听觉反应，不能凭造型引用推断他看见信封。遮住轮廓后只剩门缝光不变，须复核能否看出停步。

24 fps 的样例里，问话后到切镜有 18 帧，第三镜首句前 44 帧，两句之间 15 帧，末句后 28 帧。末句若延至 360 帧，句后独占窗口归零，可否并行反应由原文和试读决定。把末句字幕放在 150 帧会提前透露重复来信。观众先看见信封本身合乎原场。“又”不证明投信人的身份，改成“刚”要重核重复来信的依据。

## 给自己的合成场次建计划

1. 保存获准后，复制样例到独立草稿。将 `format` 改为 `short-drama-plan/1`，填自己的 `title`。用固定 `workId` 识别同一作品，已登记作品使用 `source.project_id`。不要沿用样例的剧情、造型或时长。
2. 只用明确指定的原文。下面两种来源任选一种。前者以作品正式登记为准，连同该单元使用的设定版本核对。后者对本地单文件取指纹。命令不会替你判断改编授权、选场或修改稿件。

```powershell
node $cli drama source --project '作品目录' --unit 1 --scene S01
node $cli drama source --source '场次.md' --unit E01 --scene S01
```

3. 人工核对后将返回的 `source` 整段用于草稿。没有原文的原创构想可保留 `{"type":"original","unit":"E01","scene":"S01","file":null,"sha256":null}`。已绑定时，以下各命令均应带上同一 `--project` 或 `--source`。已绑定却未给路径时，只读检查和重开会标为 `unverified`，导出会停止，工具不会根据文件名或备注去找文件。变更时先核实原句、位置和相关镜头，不直接换哈希。

```powershell
node $cli drama check --input '草稿.json' --source '场次.md'
node $cli drama export --input '草稿.json' --source '场次.md' --out '第1版'
node $cli drama check --input '改稿.json' --source '场次.md' --previous '第1版'
node $cli drama export --input '改稿.json' --source '场次.md' --previous '第1版' --out '第2版'
node $cli drama resume --input '第2版' --source '场次.md'
```

以上相对路径都以启动命令的目录为准。示例中的新目录需在作品之外。仅输入普通 UTF-8 文件，每份不超过 8 MiB。退出码 0 表示所请求的操作完成，仍需阅读复核与缺口。1 表示报告含错误，2 表示命令、文件或格式问题。失败时保留上一版，按字段修正后重试。

## 一份计划怎么填

以样例的键名为准，一份计划一场，不懂的创作细节可在 `missing` 明列。以下扩展项按需加，不给小说和纯剧本加表单。

| 位置 | 含义 |
|---|---|
| 基本状态 | `status` 固定 `plan_only`，`budget` 为 `{"paid":false,"limit":null}`，`renders` 为空数组。技术、表演、观众三项 `checks` 保持 `untested` |
| delivery | 宽、高、整数帧率、总帧数和采样率均为正整数。全局帧从 0 起，含起点不含终点。秒数只供阅读 |
| scene | 全场备注另用顶层 notes 字符串数组，不作对白、原文或授权。scene 按需填写 location、goal、obstacle、change、before、after、timing、risks、adaptation、knowledge 等文字，记录取舍、知情顺序和试读风险 |
| cast、set | 每人一个稳定 id，本场造型用 look，面貌、衣着、声音均为文字草案。references 为参考说明数组。空间用 blocking 记站位、轴线和光向，props 列唯一道具名 |
| shots | 按呈现顺序列出，id 与位置分开，插镜另给编号，旧镜不用重编号。range 为全局区间。looks 可为空，引用造型不代表露脸。first、motion、sound、in、out、cut 分别写首帧、动作、环境声、前后状态与切出依据 |
| 镜内可选项 | visible 引用可见人物 id，mentions 引用仅被提及的人物 id，props 引用道具名，dependsOn 引用上游镜号，均为数组。performance 写表演提示，notes 是不表演的备注数组。连续动作需要精确核对时可加 states，如 `{"in":{},"out":{"蓝信封":"桌面朝上"}}`。相邻镜同物件状态码须一致。倒叙和交叉剪辑进入另一条线时，可在切入镜声明 `continuous` 为 false，分别核对各条线的状态。特殊转场写入 transition 作为待核说明，主画面仍须连续，叠层另列 |
| cues | 无对白用空数组。speaker 引人物 id，mode 选 onscreen、offscreen、voiceover，range 用全局帧，text 留原话。direction 可写意图。跨镜声明 bridge 为 true，抢话声明 overlap 为 true，叠声不累加时长 |
| groups、overlays | 可选连读组如 `[{"id":"尾段","shots":["E01-S01-02","E01-S01-03"]}]`，按相邻镜号派生组内时间。叠层如 `[{"id":"字幕1","range":[290,332],"text":"又来了一封。"}]`，另核对披露时点 |

`anchors` 是可选依据数组。用全文件从 1 开始的行号和整行原文，对应镜中原话或动作片段。下例行号仅作格式示范。目标是对白时加 speaker 和从 0 起的 cue 序号，其他位置用 first、motion、cut 或 sound。语义是否成立仍需人工核实。

```json
[
  {"id":"问","basis":"source","line":7,"original":"门外的周师傅（画外）　能锁门了吗？","shot":"E01-S01-01","field":"cue","cue":0,"speaker":"ZH","quote":"能锁门了吗？"},
  {"id":"演法","basis":"suggestion","shot":"E01-S01-03","field":"motion","quote":"转向画右门边"}
]
```

不确定的新增内容用 `pending`。建议和待确认项均不能填原文行号或原句。逐项核对原文与新增动作，不能只看时长。改词、改时长或换角色卡后查 `impact`、`usage` 和相邻镜衔接，位移建议不会自动改帧。

单独改一镜长度导致主画面重叠或空缺时，`retime_preview` 按当前镜序和各镜长度估算总帧与位移，错误仍会阻断导出。例中只把第二镜终点从 204 改为 216，第三镜需移到 [216,372)，总帧数需改成 372。对照实际台词再决定是否一起移动。

## 回填人工意见

从保存后的 `resume` 结果复制 `review_template` 对象到独立的 `意见.json`。只留本次要评的行，保留作品、版本、镜号和哈希，填 reviewer、at（如 `2026-12-14T15:00:00+08:00`）与 note。使用已核实来源的同一版计划，另建目录。

```powershell
node $cli drama export --input '第2版/plan.json' --previous '第2版' --source '场次.md' --reviews '意见.json' --out '第2版带意见'
node $cli drama resume --input '第2版带意见' --source '场次.md'
```

`next_shot` 表示下一镜尚无本版意见。重开时 `impact` 保留上次改版的影响范围。换版后原意见只作历史参考。纸评与真人试读分开记录，先留无提示复述，再对照意图。意见只作记录，作者采用仍需单独决定。

给读者的副本只留按呈现顺序排列的可见动作、声音、原话和指定字幕。去掉暗示答案的标题、导演说明和题号含义，另记删节。先问“按顺序发生了什么？哪里改变了你的判断？还有哪些事说不准？”留原答后再问动作或词句依据。记录读者代号、版本、定位与分歧。缺依据、遮挡和个人理解分开处理。修订后换未见答案的人复读。
