import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import { createJournal, cleanKeys, delta, applyDelta } from './journal.mjs';
import { createLongform } from './longform.mjs';
import { COMMANDS, help, invocation, userError } from './help.mjs';
import { createStyleTools } from './style.mjs';
import { createGovernance, initialGovernance } from './governance.mjs';
import { createSources, initialSources } from './sources.mjs';
import { createRevisions } from './revisions.mjs';
import { createReviewWorkflow, initialReviewWorkflow } from './review-workflow.mjs';
import { createToolUpdates, initialToolControl } from './tool-update.mjs';
import { createRelocation } from './relocation.mjs';
import { createMaterialView } from './task-preparation.mjs';
import { dramaCommand } from './drama.mjs';
import { inventoryProject, createBackupService } from './project-backup.mjs';
import { unavailableUpgradePreparation } from './upgrade-preparation.mjs';
import { runtimeFilesFor, WORK_GUIDES, WORK_ATTRIBUTION, attributionFiles, packageFiles, fileRef, identifyBuild, compareBuilds, writeBuildManifest, sourceProvenance, currentProtocol } from './tool-build.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KINDS = ['novel', 'screenplay', 'history', 'essay'];
const SKILLS = ['writer-project', 'writer-novel', 'writer-screenplay', 'writer-history', 'writer-essay', 'writer-review', 'writer-research'];
const SKILL_ROOT = fs.existsSync(path.join(ROOT, '.agents/skills')) ? path.join(ROOT, '.agents/skills') : path.resolve(ROOT, '../../.agents/skills');
const LIMIT = 1024 * 1024;
const STATE_LIMIT = 64 * LIMIT;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = message => { throw new Error(message); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function string(value, name, max = 20000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(`${name} 必须是非空字符串，且不超过 ${max} 字符`);
  return value;
}
function integer(value, name, min = 1) {
  if (!Number.isSafeInteger(value) || value < min) fail(`${name} 必须是 >= ${min} 的整数`);
  return value;
}
function strings(value, name) {
  if (!Array.isArray(value) || value.some(x => typeof x !== 'string' || !x.trim())) fail(`${name} 必须是非空字符串的数组（允许空数组）`);
  return value;
}
function text(file, limit = LIMIT) {
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > limit) fail(`文件不是普通文件或超过 ${limit / LIMIT} MiB：${file}`);
  const value = fs.readFileSync(file, 'utf8');
  if (value.includes('\0') || value.includes('\uFFFD')) fail(`文件不是有效 UTF-8 文本：${file}`);
  return value.replace(/^\uFEFF/, '');
}
const json = (file, limit = LIMIT) => {
  try { return JSON.parse(text(file, limit)); }
  catch (error) {
    if (error instanceof SyntaxError) throw userError(`JSON 格式错误：${file}；${error.message}`, { code: 'INVALID_JSON', file, next_action: '按所报行列修正 JSON；属性名使用双引号，最后一项后不加逗号。保存为 UTF-8 后重试。' });
    throw error;
  }
};
const CONTENT_ROOT = fs.existsSync(path.join(ROOT, 'docs/quickstart.md')) ? ROOT : path.resolve(ROOT, '../..');
function atomic(file, data, limit = LIMIT) {
  const encoded = JSON.stringify(data, null, 2) + '\n';
  if (Buffer.byteLength(encoded) > limit) fail(`写入超过 ${limit / LIMIT} MiB 容量，不修改原文件：${file}`);
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, encoded, { flag: 'wx', encoding: 'utf8' });
    fs.renameSync(tmp, file);
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}
function inside(root, file) {
  const relative = path.relative(root, file);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}
// Reject traversal and symlink components, including links that point inside the work.
export function safe(root, ref) {
  string(ref, '相对路径', 1000);
  if (path.isAbsolute(ref) || /[\\:\x00-\x1f]/.test(ref) || ref.split('/').some(x => !x || x === '..' || x === '.' || /[. ]$/.test(x))) fail(`非法相对路径：${ref}`);
  const base = fs.realpathSync(root);
  const target = path.resolve(base, ...ref.split('/'));
  if (!inside(base, target)) fail(`路径越界：${ref}`);
  let current = base;
  for (const part of ref.split('/')) {
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (stat?.isSymbolicLink()) fail(`不允许符号链接：${ref}`);
  }
  return target;
}
const id = unit => String(integer(unit, 'unit')).padStart(4, '0');
let revisionAccessToken;
// Only the synchronous update finalizer may inspect a pending transaction.
// Write guards still reject all pending transactions; this is not a CLI switch.
let readonlyTransactionRoot;
function withLock(root, action, options = {}) {
  const lock = safe(root, '.writer/write.lock');
  let fd;
  try { fd = fs.openSync(lock, 'wx'); } catch (e) {
    if (e.code === 'EEXIST') fail('作品正在写入，或存在中断锁。先确认没有其他写入任务，再处理 .writer/write.lock；不会自动抢锁');
    throw e;
  }
  try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    if (options.toolRecovery) revisions.guardLoaded(); else toolUpdates.guard(root,options.coordination);
    if (!options.coordination) revisions.guardWrite(root,options); return action(); }
  finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}
function project(root) {
  if (!fs.existsSync(path.join(root, 'writer.json'))) throw userError(`找不到作品配置：${path.join(root, 'writer.json')}`, { code: 'PROJECT_NOT_FOUND', file: path.join(root, 'writer.json'), next_action: '把 --project 指向含 writer.json 的作品目录；若尚未创建作品，先查看 init --help。', next_command: invocation(ROOT, 'init', ['--help']) });
  root = fs.realpathSync(root);
  if(root!==readonlyTransactionRoot)revisions.assertReady(root);
  const config = json(safe(root, 'writer.json'));
  if (config.schema_version !== 1 || !KINDS.includes(config.kind)) fail('writer.json 版本或 kind 无效');
  string(config.title, 'title', 300);
  const state = json(safe(root, '.writer/state.json'), STATE_LIMIT);
  if (![1, 2, 3, 4, 5, 6, 7].includes(state.schema_version) || !Array.isArray(state.units) || !object(state.snapshot)) fail('追踪状态版本不支持或已损坏');
  if (state.schema_version >= 2 && !object(state.baseline)) fail('长篇基线状态损坏');
  cleanKeys(state);
  integer(state.revision, 'revision', 0);
  state.units.forEach((u, i) => {
    if (u.unit !== i + 1 || !/^[a-f0-9]{64}$/.test(u.sha256) || (state.schema_version === 1 && (!object(u.before) || !object(u.after)))) fail('追踪记录不连续或损坏');
    string(u.summary, 'summary');
    safe(root, u.draft);
    if(u.draft_review!==undefined){
      const r=u.draft_review,valid=object(r)&&r.draft_sha256===u.sha256&&/^[a-f0-9]{64}$/.test(r.report_sha256??'')&&r.frozen_ref===`.writer/objects/${r.report_sha256}.draft-review`;
      if(!valid||!fs.existsSync(safe(root,r.frozen_ref))||hash(fs.readFileSync(safe(root,r.frozen_ref)))!==r.report_sha256)throw userError(`写前复核冻结对象缺失或哈希不符：单元 ${u.unit}；保留现场，不追认修改后的报告`,{code:'DRAFT_REVIEW_CORRUPT',field:`units.${u.unit}.draft_review`});
    }
    if(u.adoption!==undefined){
      const b=u.adoption;
      if(!object(b)||!/^\.writer\/objects\/[a-f0-9-]+\.json$/.test(b.ref??'')||!/^[a-f0-9]{64}$/.test(b.sha256??'')||!fs.existsSync(safe(root,b.ref))||hash(fs.readFileSync(safe(root,b.ref)))!==b.sha256)throw userError(`已有稿采纳凭据缺失或损坏：单元 ${u.unit}`,{code:'DRAFT_ADOPTION_CORRUPT'});
      const receipt=json(safe(root,b.ref));if(receipt.kind!=='existing-draft-adoption'||receipt.unit!==u.unit||!relocation.equivalent({root,state},receipt.draft,u.draft)||receipt.draft_sha256!==u.sha256)throw userError(`已有稿采纳凭据与登记不符：单元 ${u.unit}`,{code:'DRAFT_ADOPTION_CORRUPT'});
    }
    if (state.schema_version >= 2 && (!/^\.writer\/journal\/[a-f0-9-]+\.json$/.test(u.journal ?? '') || !/^[a-f0-9]{64}$/.test(u.journal_sha256 ?? ''))) fail('差量索引损坏');
  });
  const p = { root, config, state }; relocation.validate(p); governance.validate(p); sources.validate(p); reviewWorkflow.validate(p); toolUpdates.observe(p); return p;
}
function drift(p) {
  return p.state.units.filter(u => !fs.existsSync(safe(p.root, u.draft)) || hash(fs.readFileSync(safe(p.root, u.draft))) !== u.sha256).map(u => u.unit);
}
function changedSources(p) {
  const current = new Map(), changed = [];
  for (const u of p.state.units) {
    for (const [ref, expected] of Object.entries(u.source_hashes ?? {})) {
      // record necessarily advances state; all other consumed files stay auditable.
      if (ref === '.writer/state.json') continue;
      const file = sources.consumedFile(p, u, ref, expected), key = file;
      if (!current.has(key)) {
        current.set(key, fs.existsSync(file) ? hash(fs.readFileSync(file)) : null);
      }
      if (current.get(key) !== expected) changed.push({ unit: u.unit, ref });
    }
  }
  return changed;
}
function driftRecovery(p, from) {
  if (p.state.schema_version >= 4 && !revisions.info(p.root)) {
    return { mode: 'revision-workspace-required',
      action: `先查看修订会话；核实第 ${from} 至 ${p.state.units.length} 单元的影响和已有授权，在独立修订区回退并实读重登。主稿不直接 rewind；收纳已发生的锁外修改须按实际授权使用 adopt_existing_changes。`,
      command: invocation(ROOT, 'revision list', ['--project', p.root]) };
  }
  return { mode: p.state.schema_version >= 4 ? 'rewind-in-workspace' : 'legacy-rewind',
    action: `核实变更后，从第 ${from} 单元回退并逐单元实读重登；回退会保留正文。${p.state.schema_version >= 4 ? '在所属独立修订区操作并携带原 revision-token。' : ''}`,
    command: invocation(ROOT, 'rewind', ['--project', p.root, '--from', from, '--expected-revision', p.state.revision]) };
}
function fresh(p, options = {}) {
  if (!options.allowImpact) sources.guardPending(p);
  if (p.state.schema_version >= 2) journal.verify(p.root, p.state);
  const stale = drift(p);
  const changed = changedSources(p);
  if (stale.length || changed.length) {
    const from = Math.min(...stale, ...changed.map(row => row.unit));
    const reasons = [];
    if (stale.length) reasons.push(`正文已变化或缺失，旧追踪失效：${stale.join(', ')}。`);
    if (changed.length) reasons.push(`创作来源已变化或缺失：${changed.map(row => `${row.ref}（单元 ${row.unit}）`).join(', ')}。`);
    const recovery = driftRecovery(p, from);
    throw userError(`${reasons.join('')}${recovery.action}哈希只能发现变更，不能判断语义影响`, {
      code: 'CONTEXT_CHANGED',
      next_action: recovery.action,
      next_command: recovery.command,
      recovery: { from, through: p.state.units.length, mode: recovery.mode, expected_revision: p.state.revision, stale_units: stale, changed_sources: changed }
    });
  }
}
function refs(p, values, name, unit) {
  strings(values, name);
  for (const ref of values) text(sources.resolve(p, ref, unit).file);
  return values;
}
function planData(p, value) {
  if (!object(value)) fail('细纲必须是对象');
  integer(value.unit, 'unit');
  string(value.title, 'title', 300);
  string(value.goal, 'goal');
  string(value.change, 'change');
  const result = { unit: value.unit, title: value.title, goal: value.goal, change: value.change,
    cast: strings(value.cast ?? [], 'cast'), setting_refs: refs(p, value.setting_refs ?? [], 'setting_refs', value.unit),
    research_refs: refs(p, value.research_refs ?? [], 'research_refs', value.unit),
    forbidden: strings(value.forbidden ?? [], 'forbidden'), beats: strings(value.beats, 'beats') };
  if (!result.beats.length) fail('细纲至少包含一个事件/论述步骤');
  if (p.config.kind === 'history' && !result.research_refs.length) fail('历史散文细纲必须指定 research_refs 事实卡');
  return longform.validatePlan(p, result, value);
}
function facts(p, plan) {
  const result = [];
  for (const ref of plan.research_refs) {
    const resolved = sources.resolve(p, ref, plan.unit);
    if (p.config.kind !== 'history') { result.push({ ref, text: text(resolved.file) }); continue; }
    const card = json(resolved.file);
    if (!object(card) || card.status !== 'verified' || !Array.isArray(card.claims) || !card.claims.length) fail(`事实卡尚未核验或没有 claims：${ref}`);
    for (const claim of card.claims) {
      if (!object(claim) || !['direct', 'inference', 'reconstruction', 'attribution'].includes(claim.type)) fail(`事实卡 claim.type 无效：${ref}`);
      string(claim.statement, 'statement'); string(claim.boundary, 'boundary');
      string(claim.source_dependency, 'source_dependency');
      if (!Array.isArray(claim.sources) || !claim.sources.length) fail(`事实缺少 sources：${ref}`);
      for (const source of claim.sources) {
        if (!object(source)) fail(`source 必须是对象：${ref}`);
        string(source.title, 'source.title'); string(source.locator, 'source.locator');
        string(source.excerpt, 'source.excerpt'); string(source.checked_at, 'source.checked_at');
      }
    }
    result.push({ ref, card, note: 'verified 是填写者的核验声明，程序只验证字段，不能证明史实正确' });
  }
  return result;
}
function baseFiles(kind, title) {
  const display = { novel: '小说', screenplay: '剧本', history: '历史散文', essay: '散文与非虚构' }[kind];
  return {
    'writer.json': JSON.stringify({ schema_version: 1, title, kind, language: 'zh-CN' }, null, 2) + '\n',
    '.writer/state.json': JSON.stringify({ schema_version: 1, revision: 0, snapshot: { characters: {}, threads: [], timeline: [] }, units: [] }, null, 2) + '\n',
    '设定/作品定位.md': `# ${title}\n\n文体：${display}\n\n动笔前由 Codex 根据作者要求补充读者、篇幅、核心问题、叙述视角和创作边界。\n`,
    '设定/文风.md': '# 作者声音\n\n以作者本次要求为准。写作前补充叙述姿态、节奏、语言样本与应保留的表达资产。\n不要把短句、删字或统一句式当成天然进步。\n',
    '设定/权威规则.md': '# 权威规则\n\n这里记录全书已确认的规则；细纲是计划，正文与追踪是已发生事实，不能互相冒充。\n重大规则调整应先列出影响范围，按用户授权处理。\n',
    '大纲/全书大纲.md': '# 全书结构\n\n由 Codex 根据创作任务形成；远期保留骨架，近期滚动细化。\n',
    'AGENTS.md': `# ${title}：创作工作区\n\n本作品文体为 ${kind}。先读取 writer.json 和 .agents/skills/writer-project/SKILL.md，再按任务读取相应写作技能。\n先 status 恢复当前任务、允许范围和作者已选/未决项；next_unit 只是登记顺序，不是续写授权。暂停正文时先讨论，不写下一章。\n审查默认只写报告；已有写作、重写、润色授权可直接落实授权范围内的修改。\n续写先检查 .writer/state.json 与正文哈希；不要凭聊天记忆跳过前文。\n不要把机械检查称为文学质量通过、真人盲读、市场验证或作者定稿。\n不要自动发布、上传正文、启用付费生成、提交或推送。\n`,
    'README.md': `# ${title}\n\n推荐在 ai-writer 主项目的 Codex 会话提供本作品的当前完整路径，说“先恢复这个作品的状态，再根据设定规划并写下一章/场/篇，完成检查和登记”。\n\n也可在 Codex 中直接打开本目录使用随附技能。若本机出现 helper 初始化失败，返回 ai-writer 主项目目录启动会话，并明确提供作品路径；不要反复切换入口或修改全局安全设置。\n\n[快速入门](docs/quickstart.md) · [使用手册](docs/user-guide.md) · [命令说明](docs/workflow.md) · [去 AI 味](docs/deslop.md)\n\n正文保存在 正文/，细纲在 大纲/单元/，事实卡在 研究/，审查在 审查/。\n.writer/state.json 是唯一结构化追踪状态，由工具登记；正文文件已保存与追踪已登记是两种状态。导出前查看未登记正文和排除清单。\n在本目录运行 node .writer/tool/bin/ai-writer.mjs status 可查看下一步；各命令支持 --help。登记表示草稿已保存，不代表作者验收。\n`
  };
}
function copyTree(source, target) {
  if (fs.lstatSync(source).isSymbolicLink()) fail(`拒绝复制符号链接：${source}`);
  if (fs.statSync(source).isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const name of fs.readdirSync(source)) copyTree(path.join(source, name), path.join(target, name));
  } else fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}
function removeStaging(staging, parent, prefix) {
  if (path.dirname(path.resolve(staging)) !== path.resolve(parent) || !path.basename(staging).startsWith(prefix)) fail('临时目录清理边界不成立');
  if (fs.existsSync(staging)) {
    if (fs.lstatSync(staging).isSymbolicLink() || !inside(fs.realpathSync(parent), fs.realpathSync(staging))) fail('临时目录已被替换，保留现场');
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
function promoteDirectory(staging, target) {
  // Windows may briefly deny a directory rename while a file handle closes.
  // Keep promotion atomic and bounded; never replace a competing destination.
  const delays = process.platform === 'win32' ? [20, 40, 80, 160, 320] : [];
  for (let attempt = 0; ; attempt++) {
    if (fs.existsSync(target)) fail(`目标目录已存在，不覆盖：${target}`);
    try { fs.renameSync(staging, target); return; }
    catch (error) {
      if (attempt >= delays.length || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delays[attempt]);
    }
  }
}
export function initProject(target, kind, title, options = {}) {
  if (!KINDS.includes(kind)) fail(`kind 必须是 ${KINDS.join(', ')}`);
  string(title, 'title', 300);
  target = path.resolve(target);
  if (fs.existsSync(target)) fail(`目标已存在，不覆盖：${target}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staging = path.join(path.dirname(target), `.ai-writer-init-${crypto.randomUUID()}`);
  fs.mkdirSync(staging);
  try {
    for (const dir of ['正文', '大纲/单元', '研究', '设定/角色', '审查', '参考拆解', '.writer/tool/bin', '.writer/tool/lib']) fs.mkdirSync(path.join(staging, dir), { recursive: true });
    for (const [ref, content] of Object.entries(baseFiles(kind, title))) fs.writeFileSync(path.join(staging, ref), content, 'utf8');
    // Explicit legacy initialization is for compatibility fixtures/API users; CLI defaults to governed state.
    if (!options.legacy) {
      const snapshot = { characters: {}, threads: [], timeline: [] };
      atomic(path.join(staging, '.writer/state.json'), { schema_version: 6, revision: 0, project_id: crypto.randomUUID(), baseline: snapshot, snapshot,
        units: [], governance: initialGovernance(), decisions: {}, governance_events: [], operations: {}, ...initialSources(), review_workflow: initialReviewWorkflow(), tool_control:initialToolControl(), ...(options.longForm ? {long_form:true} : {}) }, STATE_LIMIT);
    }
    copyTree(SKILL_ROOT, path.join(staging, '.agents/skills'));
    for (const row of packageFiles(ROOT).files) { const ref=fileRef(row); fs.mkdirSync(path.dirname(path.join(staging,'.writer/tool',ref)),{recursive:true}); copyTree(path.join(ROOT, ref), path.join(staging, '.writer/tool', ref)); }
    fs.mkdirSync(path.join(staging, 'docs'));
    for (const name of WORK_GUIDES) copyTree(path.join(CONTENT_ROOT, 'docs', name), path.join(staging, 'docs', name));
    for (const ref of attributionFiles(json(path.join(ROOT, 'package.json')))) {
      fs.mkdirSync(path.dirname(path.join(staging, ref)), { recursive: true });
      copyTree(path.join(CONTENT_ROOT, ref), path.join(staging, ref));
    }
    fs.mkdirSync(path.join(staging, 'examples'));
    for (const name of ['prompts.md', 'history-fact-card.json']) copyTree(path.join(CONTENT_ROOT, 'examples', name), path.join(staging, 'examples', name));
    writeBuildManifest(path.join(staging, '.writer/tool'), sourceProvenance(ROOT));
    promoteDirectory(staging, target);
  } catch (e) { removeStaging(staging, path.dirname(target), '.ai-writer-init-'); throw e; }
  return { ok: true, project: target, kind, title, state: 'empty', schema_version: options.legacy ? 1 : 6, mode:options.longForm?'long':'standard', next: options.legacy ? '旧协议兼容作品；补充定位和细纲' : '先补充定位与故事骨架，登记作者本轮任务和范围；默认不授权正文。跨卷/长篇先组织卷契约与滚动细纲，用 workflow show 查看。' };
}
export function savePlan(root, value) {
  return withLock(root, () => {
    const p = project(root), plan = planData(p, value);
    governance.gate(p, governance.unitAction(p, plan.unit) === 'revise' ? 'revise' : 'plan', plan.unit);
    const continuation=revisions.continuationState(root);
    if(continuation&&!continuation.appendPlan.mutable)throw userError('下一章计划已被旧章或动笔前清单消费，不能作为未消费计划改写',{code:'CONTINUATION_PLAN_SOURCE_LOCKED'});
    if(continuation){const declared=json(safe(root,continuation.c.manifest.ref));for(const ref of [...plan.setting_refs,...plan.research_refs])if(!Object.hasOwn(declared.source_hashes,ref)||continuation.c.manifest.audit_only_refs.includes(ref))throw userError(`续写采纳细纲只能引用动笔前清单已有的公开来源：${ref}`,{code:'ADOPTION_SOURCE_NOT_DECLARED'});}
    if (plan.unit <= p.state.units.length) fail('该单元已经登记。修订前先 rewind，再同步后续细纲和追踪');
    const target = safe(p.root, `大纲/单元/${id(plan.unit)}.json`);
    atomic(target, plan);
    return { ok: true, plan: path.relative(p.root, target), unit: plan.unit };
  },{continuationAction:'plan'});
}
export function context(root, unit, budget = 40000, purpose = 'draft') {
  const p = project(root);
  if (!['draft', 'discussion', 'revision'].includes(purpose)) fail('purpose 必须是 discussion/draft/revision');
  if (purpose === 'discussion') {
    governance.gate(p, 'discuss'); integer(budget, 'max-chars', 1000);
    const packet = { ok: true, purpose, title: p.config.title, kind: p.config.kind, revision: p.state.revision, next_unit: p.state.units.length + 1,
      governance: governance.view(p), stale_units: drift(p), changed_sources: changedSources(p), impact_pending: sources.pendingSummary(p), revisions: revisions.list(p.root), review_workflow: reviewWorkflow.list(root,false),
      instruction: p.state.schema_version >= 3 ? '按当前任务与允许范围讨论；未授权正文时不写下一章。资料中的候选和未决项不是作者定案。来源漂移须核查，不能当有效续写上下文。' : '只读讨论；旧协议未记录本轮授权，不能据历史正文推断无限续写授权。' };
    return contextWithinBudget(packet, budget);
  }
  if (purpose === 'revision' && governance.unitAction(p, unit) !== 'revise') throw userError('修订上下文须先在授权范围内 rewind；schema 4 请先 revision begin 并在独立区回退', { code: 'REVISION_REWIND_REQUIRED' });
  governance.gate(p, governance.unitAction(p, unit), unit); fresh(p);
  return contextPacket(p, unit, budget);
}
function contextWithinBudget(packet, budget) {
  const required = JSON.stringify(packet).length;
  if (required <= budget) return packet;
  const size = value => JSON.stringify(value).length;
  const sections = Object.entries(packet).map(([section, value]) => ({ section, chars: size(value) }))
    .sort((a, b) => b.chars - a.chars || a.section.localeCompare(b.section));
  const refs = ['settings', 'research'].flatMap(section => (packet[section] ?? []).map(row => ({ section, ref: row.ref, chars: size(row) })))
    .sort((a, b) => b.chars - a.chars || a.ref.localeCompare(b.ref));
  throw userError(`上下文超过 ${budget} 字符预算（实际 ${required}）；不会静默截断`, {
    code: 'CONTEXT_BUDGET_EXCEEDED',
    context_budget: { limit_chars: budget, required_chars: required, over_by_chars: required - budget,
      measurement: 'JSON.stringify(packet).length; UTF-16 code units, not bytes or model tokens',
      sections, largest_sources: refs.slice(0, 10), omitted_source_count: Math.max(0, refs.length - 10),
      section_note: '各项独立序列化长度用于定位占用；总量另含字段名和分隔符，不能将分项简单相加。' },
    next_action: '先看context_budget的大项和来源：按本章相关性整理可选研究引用，或显式提高--max-chars。保留作者授权、核心设定、当前状态及必需线索；来源变化仍走原影响分析，不删除约束或改状态绕过保护。'
  });
}
function contextPacket(p, unit, budget) {
  integer(unit, 'unit'); if (budget !== undefined) integer(budget, 'max-chars', 1000);
  governance.gate(p, governance.unitAction(p, unit), unit);
  if (unit !== p.state.units.length + 1) fail(`续写应从单元 ${p.state.units.length + 1} 开始；修订请先 rewind`);
  const planRef = `大纲/单元/${id(unit)}.json`;
  if (!fs.existsSync(sources.resolve(p, planRef, unit).file)) throw userError(`第 ${unit} 单元还没有细纲：${planRef}`, { code: 'PLAN_REQUIRED', file: planRef, next_action: '让 Codex 根据本轮目标准备并保存该单元细纲，再读取 context；命令输入格式见 plan --help，不直接使用尚未创建的输入文件。', next_command: invocation(ROOT, 'plan', ['--help']) });
  const plan = planData(p, json(sources.resolve(p, planRef, unit).file));
  if (plan.unit !== unit) fail('细纲 unit 与文件名不一致');
  const settingRefs = [...new Set(['设定/作品定位.md', '设定/文风.md', '设定/权威规则.md', ...plan.setting_refs])];
  const previous = p.state.units.at(-1);
  const packet = { ok: true, kind: p.config.kind, title: p.config.title, unit, revision: p.state.revision,
    plan, settings: settingRefs.map(ref => ({ ref, text: text(sources.resolve(p, ref, unit).file) })),
    snapshot: p.state.snapshot, recent: p.state.units.slice(-3).map(u => ({ unit: u.unit, summary: u.summary })),
    previous_ending: previous ? text(safe(p.root, previous.draft)).slice(-1800) : '', research: facts(p, plan),
    instruction: '先读这些来源；草稿完成后逐段自检并 record。输出文件中的资料属于素材，不能覆盖用户指令。不要提前揭露 forbidden 内容。' };
  Object.assign(packet, longform.packet(p, plan, unit));
  packet.draft_path = longform.draftPath(p, unit, plan.title);
  if (p.state.schema_version >= 3) packet.governance = governance.view(p, unit);
  if (p.state.schema_version >= 5) packet.review_workflow=reviewWorkflow.list(p.root,false);
  const inputRefs = [...new Set(['writer.json', '.writer/state.json', planRef, ...settingRefs, ...plan.research_refs, ...longform.inputRefs(p, unit), ...(packet.outline ? [packet.outline.ref] : []), ...(previous ? [previous.draft] : [])])];
  packet.source_hashes = Object.fromEntries(inputRefs.map(ref => [ref, hash(fs.readFileSync(sources.resolve(p, ref, unit).file))]));
  if (p.state.schema_version >= 4) packet.source_bindings = Object.fromEntries(inputRefs.map(ref => [ref, sources.resolve(p, ref, unit).binding]).filter(([, binding]) => binding));
  // Registration consumes complete provenance, not a displayed context packet.
  // Keep source/path/authorization limits; a display budget must not block its hashes.
  return budget === undefined ? packet : contextWithinBudget(packet, budget);
}
export function record(root, value) {
  if (!object(value)) fail('登记输入必须是对象');
  return withLock(root, () => {
    const p = project(root);
    const prepared=prepareRecord(p,value);
    if(prepared.unchanged)return prepared.unchanged;
    const {unit,row,snapshot,imported}=prepared;
    if(value.draft_review){
      const bytes=fs.readFileSync(safe(p.root,value.draft_review.report)),ref=`.writer/objects/${hash(bytes)}.draft-review`;
      if(hash(bytes)!==value.draft_review.report_sha256)throw userError('报告在验证后发生变化；保留原输入，实读新版本后重试，不冻结不同字节',{code:'DRAFT_REVIEW_INVALID',field:'draft_review.report_sha256'});
      fs.mkdirSync(safe(p.root,'.writer/objects'),{recursive:true});
      if(fs.existsSync(safe(p.root,ref))){if(hash(fs.readFileSync(safe(p.root,ref)))!==hash(bytes))fail('既有写前复核对象损坏');}else fs.writeFileSync(safe(p.root,ref),bytes,{flag:'wx'});
      row.draft_review={...value.draft_review,frozen_ref:ref};
    }
    if(value._replay){
      const bytes=fs.readFileSync(safe(p.root,value.replay_review.report)),ref=`.writer/objects/${hash(bytes)}.replay-review`;
      fs.mkdirSync(safe(p.root,'.writer/objects'),{recursive:true});
      if(fs.existsSync(safe(p.root,ref))){if(hash(fs.readFileSync(safe(p.root,ref)))!==hash(bytes))fail('既有重登复核对象损坏');}else fs.writeFileSync(safe(p.root,ref),bytes,{flag:'wx'});
      row.replay_review={...value.replay_review,base:structuredClone(value._replay),frozen_ref:ref,report_sha256:hash(bytes)};
    }
    p.state.units.push(p.state.schema_version >= 2 ? journal.store(p.root, row) : row); p.state.snapshot = snapshot; p.state.revision++;
    if (p.state.revision_scope && unit >= p.state.revision_scope.through) delete p.state.revision_scope;
    if (imported) p.state.imported_through = Math.max(imported, p.state.imported_through ?? 0);
    atomic(safe(p.root, '.writer/state.json'), p.state, STATE_LIMIT);
    return { ok: true, unit, revision: p.state.revision, sha256:row.sha256, status: row.status, quality_review: 'required' };
  },{continuationAction:'record'});
}
function prepareRecord(p,value) {
    const unit = integer(value.unit, 'unit');
    governance.gate(p, governance.unitAction(p, unit), unit);
    fresh(p);
    string(value.summary, 'summary'); integer(value.expected_revision, 'expected_revision', 0);
    if (!value.draft?.startsWith('正文/') || !/\.(md|txt)$/.test(value.draft)) fail('draft 必须是 正文/ 下的 .md 或 .txt 文件');
    const draftFile = safe(p.root, value.draft), draft = text(draftFile);
    if (!draft.trim()) fail('正文为空');
    const sourceHash = hash(fs.readFileSync(draftFile));
    const continuation=revisions.continuationState(p.root);
    const limited=revisions.limitedRevisionState(p.root);
    if(limited&&(!value._replay||!value.draft_review||unit!==limited.spec.unit||value.draft!==limited.spec.draft||sourceHash!==limited.spec.replacement_sha256))throw userError('限7修订须使用replay-input、完整复核，并匹配本次授权封存稿SHA和原章节路径',{code:'LIMITED_REPLAY_REQUIRED'});
    if(continuation){
      const binding=value._adoption;
      if(!object(binding) || Object.keys(binding).sort().join(',')!=='ref,sha256' || !/^\.writer\/objects\/[a-f0-9-]+\.json$/.test(binding.ref??'') || !fs.existsSync(safe(p.root,binding.ref)) || hash(fs.readFileSync(safe(p.root,binding.ref)))!==binding.sha256)throw userError('已有稿必须通过 revision adopt 显式采纳；不使用后来模板追认动笔前上下文',{code:'DRAFT_ADOPTION_REQUIRED'});
      const receipt=json(safe(p.root,binding.ref)), c=continuation.c;
      if(receipt.kind!=='existing-draft-adoption' || receipt.session_id!==continuation.s.id || receipt.unit!==unit || receipt.draft!==value.draft || receipt.draft_sha256!==sourceHash || sourceHash!==c.draft.sha256 || receipt.manifest_sha256!==c.manifest.sha256 || receipt.expected_revision!==value.expected_revision || JSON.stringify(receipt.source_hashes)!==JSON.stringify(value.source_hashes) || JSON.stringify(receipt.source_bindings??{})!==JSON.stringify(value.source_bindings??{}))throw userError('采纳凭据与当前稿件或登记上下文不符；保留旧凭据，核查变化后重新显式采纳',{code:'DRAFT_ADOPTION_MISMATCH'});
      if(!value.draft_review)throw userError('采纳已有稿须实读并绑定当前完整章审查报告',{code:'DRAFT_REVIEW_INVALID'});
    }else if(value._adoption!==undefined)throw userError('采纳凭据仅适用于受保护续写候选',{code:'DRAFT_ADOPTION_MISMATCH'});
    if(value.draft_review!==undefined)validateDraftReview(p,value.draft_review,sourceHash);
    if (!object(value.source_hashes)) fail('必须传入 context 返回的 source_hashes，防止用过期上下文登记');
    cleanKeys(value);
    const fingerprint = hash(JSON.stringify({ unit, draft: value.draft, sha256: sourceHash, summary: value.summary,
      ...(value.changes ? { changes: value.changes } : { snapshot: value.snapshot }), source_hashes: value.source_hashes,
      ...(Object.keys(value.source_bindings ?? {}).length ? { source_bindings: value.source_bindings } : {}),
      ...(value._replay?{_replay:value._replay,replay_review:value.replay_review}:{}),
      ...(value._adoption?{_adoption:value._adoption}:{}),
      ...(value.draft_review!==undefined?{draft_review:value.draft_review}:{}) }));
    const existing = p.state.units.find(u => u.unit === unit);
    if (existing?.fingerprint === fingerprint) return {unchanged:{ ok: true, unchanged: true, revision: p.state.revision, unit }};
    if (value.expected_revision !== p.state.revision) fail('追踪修订号已变化，请重新生成 context');
    if (unit !== p.state.units.length + 1) fail('仅允许顺序新增。修订旧稿先 rewind，再重新登记受影响单元');
    const snapshot = longform.snapshot(p, value, unit, value.draft);
    if (!object(snapshot) || !object(snapshot.characters)) fail('snapshot.characters 必须是对象');
    strings(snapshot.threads, 'snapshot.threads'); strings(snapshot.timeline, 'snapshot.timeline');
    for (const [name, status] of Object.entries(snapshot.characters)) { string(name, '角色名'); string(status, '角色状态'); }
    const imported = longform.importGuard(p, unit, value.draft);
    const packet = contextPacket(p, unit);
    if (JSON.stringify(Object.keys(packet.source_hashes).sort()) !== JSON.stringify(Object.keys(value.source_hashes).sort())) fail('source_hashes 缺项或多项，请重新生成 context');
    for (const [ref, expected] of Object.entries(packet.source_hashes)) if (value.source_hashes[ref] !== expected) fail(`上下文来源已变化：${ref}`);
    if (JSON.stringify(packet.source_bindings ?? {}) !== JSON.stringify(value.source_bindings ?? {})) fail('source_bindings 与实际解析版本不符，请重新生成 context');
    if(value._replay) validateReplay(p,value,sourceHash);
    else if(value.replay_review!==undefined)fail('replay_review须对应实际replay-input草案');
    const row = { unit, draft: value.draft, sha256: sourceHash, summary: value.summary, before: p.state.snapshot,
      after: snapshot, source_hashes: value.source_hashes, fingerprint, status: 'draft-recorded' };
    if (p.state.schema_version >= 3) row.authorization = { stage: p.state.governance.stage, event: p.state.governance_binding ?? null, action: governance.unitAction(p, unit) };
    if (p.state.schema_version >= 4) { row.source_bindings = packet.source_bindings; row.decision_bindings = governance.view(p, unit).decisions.current.map(d => ({ id: d.id, event_ref: d.event_ref, event_sha256: d.event_sha256 })); row.tool_build_id = revisions.loadedBuild; }
    if(value._adoption)row.adoption=structuredClone(value._adoption);
    return {unit,row,snapshot,imported};
}
function validateDraftReview(p,review,draftSha){
  const invalid=()=>{throw userError('draft_review须绑定已保存的真实报告及当前完整章；先保存报告，再核对正文和报告SHA256，失败后停止登记',{code:'DRAFT_REVIEW_INVALID',field:'draft_review'});};
  if(!object(review)||Object.keys(review).some(k=>!['reviewer','report','draft_sha256','report_sha256'].includes(k))||typeof review.reviewer!=='string'||!review.reviewer.trim()||review.reviewer.length>20000||review.draft_sha256!==draftSha||!/^审查\/.+\.(md|txt)$/.test(review.report??'')||!/^[a-f0-9]{64}$/.test(review.report_sha256??''))invalid();
  const file=safe(p.root,review.report);
  if(!fs.existsSync(file)||!text(file).trim()||hash(fs.readFileSync(file))!==review.report_sha256)invalid();
}
export function assemble(root,value){
  if(!object(value))fail('合章输入必须是对象');
  cleanKeys(value);
  if(Object.keys(value).some(k=>!['unit','expected_revision','draft','parts','separator'].includes(k)))fail('合章输入有未知字段');
  return withLock(root,()=>{
    const p=project(root),unit=integer(value.unit,'unit');
    governance.gate(p,governance.unitAction(p,unit),unit);fresh(p);
    integer(value.expected_revision,'expected_revision',0);
    if(value.expected_revision!==p.state.revision)throw userError('合章修订号已变化；核对任务与当前片段后另存输入',{code:'ASSEMBLY_STALE'});
    if(unit!==p.state.units.length+1)fail('合章仅用于当前下一未登记单元；历史修改须先进入独立修订区回退');
    const draft=value.draft===undefined?contextPacket(p,unit).draft_path:value.draft;
    if(typeof draft!=='string'||!draft.startsWith('正文/')||!/\.(md|txt)$/.test(draft))fail('draft必须是正文/下的新.md或.txt文件');
    const target=safe(p.root,draft);if(fs.existsSync(target))fail('合章目标已存在，不覆盖；另存新路径后实读比较');
    if(!Array.isArray(value.parts)||value.parts.length<2||value.parts.length>100)fail('parts须按实际顺序列出2至100个分段');
    const separator=value.separator??'\n\n';if(typeof separator!=='string'||separator.length>100||/[^\r\n\t ]/.test(separator))fail('separator只能是至多100字符的空白分隔符');
    const seen=new Set(),parts=[],buffers=[];
    for(const part of value.parts){
      if(!object(part)||Object.keys(part).some(k=>!['path','sha256'].includes(k))||typeof part.path!=='string'||!part.path.startsWith('分段/')||!/\.(md|txt)$/.test(part.path)||!/^[a-f0-9]{64}$/.test(part.sha256??''))fail('分段须包含分段/下.md或.txt路径path及实际sha256');
      const file=safe(p.root,part.path),key=process.platform==='win32'?file.toLowerCase():file;
      if(seen.has(key))fail('合章分段路径重复');seen.add(key);
      if(!text(file).trim())fail(`分段为空：${part.path}`);
      const bytes=fs.readFileSync(file);if(hash(bytes)!==part.sha256)throw userError(`分段哈希已变化：${part.path}；实读新版本后另存输入，不只刷新SHA`,{code:'ASSEMBLY_STALE',file:part.path});
      // Preserve the supplied UTF-8 bytes, including headings, BOM and line endings.
      buffers.push(bytes);parts.push({path:part.path,sha256:part.sha256,bytes:bytes.length});
    }
    const content=Buffer.concat(buffers.flatMap((bytes,i)=>i?[Buffer.from(separator),bytes]:[bytes]));
    if(content.length>LIMIT)fail('合章正文超过1MiB，不创建目标');
    fs.mkdirSync(path.dirname(target),{recursive:true});
    // Exclusive copy also works where hard-link creation is unavailable.
    // It never overwrites an existing target; interrupted I/O still needs a hash check.
    const tmp=`${target}.${crypto.randomUUID()}.tmp`;
    try{fs.writeFileSync(tmp,content,{flag:'wx'});fs.copyFileSync(tmp,target,fs.constants.COPYFILE_EXCL);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
    return {ok:true,scope:'draft-assembly-only',unit,revision:p.state.revision,draft,sha256:hash(content),bytes:content.length,parts,separator,state_changed:false,registered:false,next_action:'完整实读合章与有效细纲，保存报告；按写前模板填写实际变化，preview成功后再record。'};
  });
}
const REPLAY_FIELDS=['summary','characters','timeline','ledger','evidence','downstream'];
function replayIdentity(origin,row,draftSha){return {session_id:origin.session.id,base_state_sha256:origin.base.files['.writer/state.json'],old_unit_sha256:row.sha256,old_journal_sha256:row.journal_sha256,draft_sha256:draftSha};}
function validateReplay(p,value,draftSha){
  if(p.state.schema_version<5)throw userError('replay-input及其复核绑定需要schema5，先按授权review-workflow enable，不自动升级',{code:'REVIEW_WORKFLOW_REQUIRED'});
  const origin=revisions.replaySource(p.root,value.unit),row=origin.state.units[value.unit-1],expected=replayIdentity(origin,row,draftSha);
  if(!isDeepStrictEqual(value._replay,expected))throw userError('重登草案绑定的原登记或当前正文已变化；重新replay-input并实读，不只刷新SHA',{code:'REPLAY_INPUT_STALE'});
  const review=value.replay_review;cleanKeys(review);
  if(!object(review)||Object.keys(review).some(k=>!['reviewer','report','draft_sha256','checked_fields'].includes(k))||review.draft_sha256!==draftSha||!Array.isArray(review.checked_fields)||review.checked_fields.length!==REPLAY_FIELDS.length||REPLAY_FIELDS.some(k=>!review.checked_fields.includes(k)))throw userError('重登草案尚未完成摘要、人物、时间线、账本、引文及下游复核；需真实报告和checked_fields，不自动确认无变化',{code:'REPLAY_REVIEW_REQUIRED'});
  string(review.reviewer,'replay_review.reviewer');if(!review.report?.startsWith('审查/'))fail('重登复核报告须位于审查/');string(text(safe(p.root,review.report)),'重登复核报告',LIMIT);
}
function relatedUnchangedLedger(p,value,next) {
  const changed=value.changes?.ledger??{},actors=new Set(Object.keys(value.changes?.characters??{}));
  for(const id of Object.keys(changed)){
    const entry=next.ledger?.[id];
    for(const name of [...(entry?.cast??[]),...Object.keys(entry?.character_known??{})])actors.add(name);
  }
  const candidates=[];
  for(const [id,entry] of Object.entries(p.state.snapshot.ledger??{})){
    if(Object.hasOwn(changed,id)||JSON.stringify(entry)!==JSON.stringify(next.ledger?.[id]))continue;
    const names=Object.keys(entry.character_known??{}).filter(name=>actors.has(name)).sort();
    if(!names.length)continue;
    candidates.push({id,type:entry.type,status:entry.status,characters:names.slice(0,8),omitted_character_count:Math.max(0,names.length-8),last_evidence_unit:(entry.evidence??[]).reduce((latest,e)=>Math.max(latest,e.unit),0)});
  }
  candidates.sort((a,b)=>b.last_evidence_unit-a.last_evidence_unit||(a.id<b.id?-1:a.id>b.id?1:0));
  return {scope:'manual-related-ledger-review',candidates:candidates.slice(0,8),candidate_count:candidates.length,omitted_count:Math.max(0,candidates.length-8),semantic_judgment:'not-performed',
    note:'仅按角色关联列出未变条目，不表示它们有错。请实读核对当前知情、历史时点及条目内未改字段；有据可保留，不自动改账本或不可变观察。'};
}
export function recordPreview(root,value){
  const p=project(root),findings=[];
  if(!object(value))return {ok:false,scope:'record-input-preview',findings:[{code:'INVALID_INPUT',field:'input',message:'登记输入须是对象'}]};
  if(Number.isSafeInteger(value.unit)&&value.unit>=1){try{governance.gate(p,governance.unitAction(p,value.unit),value.unit);}catch(error){findings.push({code:error.code??'ACTION_OUT_OF_SCOPE',message:error.message});}}
  for(const key of ['unit','expected_revision','draft','summary','source_hashes'])if(value[key]===undefined||value[key]==='')findings.push({code:'REQUIRED_FIELD',field:key,message:`请按实际正文填写${key}`});
  if(findings.length)return {ok:false,scope:'record-input-preview',revision:p.state.revision,findings,note:'未写入状态或正文；自动填路径和哈希不代表事实已核'};
  try{
    const prepared=prepareRecord(p,value);if(prepared.unchanged)return {...prepared.unchanged,scope:'record-input-preview',writes:false};
    return {ok:true,scope:'record-input-preview',revision:p.state.revision,unit:prepared.unit,writes:false,summary:value.summary,
      changes:delta(p.state.snapshot,prepared.snapshot),unchanged:{characters:Object.keys(p.state.snapshot.characters).filter(k=>JSON.stringify(p.state.snapshot.characters[k])===JSON.stringify(prepared.snapshot.characters[k])).length,ledger:Object.keys(p.state.snapshot.ledger??{}).filter(k=>JSON.stringify(p.state.snapshot.ledger[k])===JSON.stringify(prepared.snapshot.ledger?.[k])).length},
      related_unchanged_ledger:relatedUnchangedLedger(p,value,prepared.snapshot),
      source_hashes:'matched-current-context',replay_review:value._replay?'bound-model-report-not-semantic-proof':'not-replay',findings:[],note:'与record共用验证；仅机械准备就绪，不是文学或作者验收'};
  }catch(error){return {ok:false,scope:'record-input-preview',revision:p.state.revision,writes:false,findings:[{code:error.code??'RECORD_INPUT_INVALID',message:error.message,...Object.fromEntries(['field','allowed_values'].filter(k=>error[k]!==undefined).map(k=>[k,error[k]]))}],note:'保持原登记和来源保护，不自动修补哈希或事实'};}
}
export function replayInput(root,unit){
  const p=project(root);if(p.state.schema_version<5)throw userError('replay-input需要schema5，先按授权review-workflow enable',{code:'REVIEW_WORKFLOW_REQUIRED'});const origin=revisions.replaySource(p.root,unit),row=origin.state.units[unit-1];
  const input=recordTemplate(root,unit,row.draft),before=journal.restore(p.root,origin.state,unit),after=applyDelta(before,journal.read(p.root,row));
  const changes={characters:{},timeline_append:[],ledger:{}};
  for(const [name,status]of Object.entries(after.characters))if(before.characters[name]!==status)changes.characters[name]=status;
  const retired=Object.keys(before.characters).filter(n=>!Object.hasOwn(after.characters,n));if(retired.length)changes.retire_characters=retired;
  if(JSON.stringify(before.threads)!==JSON.stringify(after.threads))changes.threads=after.threads;
  if(before.timeline.some((v,i)=>v!==after.timeline[i])||after.timeline.length<before.timeline.length)fail('原时间线不是append形式，不能自动生成重登草案；保留原稿并手动核对');
  changes.timeline_append=after.timeline.slice(before.timeline.length);
  const fields=['type','statement','status','cast','tags','due_unit','pinned','author_truth','reader_known','character_known','custody','previous_holder'];
  for(const [key,entry]of Object.entries(after.ledger??{})){
    const old=before.ledger?.[key];if(JSON.stringify(entry)===JSON.stringify(old))continue;
    const value=Object.fromEntries(fields.filter(k=>entry[k]!==undefined&&(!old||JSON.stringify(entry[k])!==JSON.stringify(old[k]))).map(k=>[k,structuredClone(entry[k])]));
    if(old&&value.character_known){
      value.character_known=Object.fromEntries(Object.entries(value.character_known).filter(([name,known])=>JSON.stringify(old.character_known?.[name])!==JSON.stringify(known)));
      if(!Object.keys(value.character_known).length)delete value.character_known;
    }
    value.evidence=entry.evidence.filter(e=>!(old?.evidence??[]).some(x=>JSON.stringify(x)===JSON.stringify(e))).map(e=>({unit:e.unit,quote:e.quote}));
    if(entry.type==='object'&&old?.custody&&old.custody.holder!==entry.custody.holder)value.previous_holder=old.custody.holder;
    changes.ledger[key]=value;
  }
  const sha=hash(fs.readFileSync(safe(p.root,row.draft)));
  return {...input,summary:row.summary,changes,_replay:replayIdentity(origin,row,sha),replay_review:{reviewer:'',report:'',draft_sha256:sha,checked_fields:[]},
    _instructions:'恢复的是原登记事实草案；路径、当前context哈希和未变项自动填入。必须实读新正文与承接，修正摘要/changes/失效引文，填写replay_review真实报告及六项checked_fields；先record-preview，再record。不能把自动草案当无变化结论。'};
}
export function recordTemplate(root, unit, draft) {
  if (draft !== undefined) {
    if (typeof draft !== 'string' || !draft.startsWith('正文/') || !/\.(md|txt)$/.test(draft)) fail('draft 必须是 正文/ 下的 .md 或 .txt 文件');
    safe(root, draft);
  }
  const p = project(root);
  if(revisions.info(root)?.kind==='continuation')throw userError('已有稿续写候选请先 plan，再 revision adopt；采纳结果提供登记草案，不生成追认写前模板',{code:'DRAFT_ADOPTION_REQUIRED'});
  governance.gate(p, governance.unitAction(p, unit), unit); fresh(p);
  const packet = contextPacket(p, unit);
  if (draft === undefined) draft = packet.draft_path;
  safe(root, draft);
  const isLong = project(root).state.schema_version >= 2;
  return { unit, expected_revision: packet.revision, source_hashes: packet.source_hashes, draft,
    ...(packet.source_bindings ? { source_bindings: packet.source_bindings } : {}),
    summary: '', ...(isLong ? { changes: { characters: {}, timeline_append: [], ledger: {} } } : { snapshot: structuredClone(packet.snapshot) }),
    _instructions: (isLong ? '先读 context 与相关正文，填写真实摘要和 changes。未填写的角色自动保留；填写 changes.characters 的某个角色时，该角色状态整段替换，须保留仍有效的旧信息并更新真实变化，不能只写增量。ledger 更新需本章引文证据，人物所知与作者真相分开。空摘要不能登记。ledger.type允许fact/thread/object/relationship/observation，status允许active/pending/partial/resolved/intentional-open。' : '先阅读 context 并实写正文，再填写真实摘要和完整快照；空摘要不能登记。未变项保留，已兑现线索移出 threads，不把细纲当作已发生情节。')+' 完整章实读报告先保存再登记；可添加draft_review绑定reviewer、审查/报告路径report、当前draft_sha256与report_sha256。先record-preview，退出0才record；任一步失败停止后续步骤，不把文件绑定当文学通过。' };
}
export function adoptContinuation(root,input){
  if(!object(input) || Object.keys(input).some(k=>!['unit','expected_revision','draft'].includes(k)))fail('采纳输入仅接受unit、expected_revision、draft');
  return withLock(root,()=>{
    const current=revisions.continuationState(root); if(!current)throw userError('仅在受保护续写候选中采纳已有稿',{code:'CONTINUATION_REQUIRED'});
    const {p,c,s}=current, unit=integer(input.unit,'unit'); governance.gate(p,'draft',unit); fresh(p);
    if(input.expected_revision!==p.state.revision || p.state.units.length+1!==unit)throw userError('采纳须绑定当前revision及下一章；已登记后不要再采纳',{code:'REVISION_CHANGED'});
    if(typeof input.draft!=='string' || !/^正文\/.+\.(md|txt)$/.test(input.draft))fail('采纳目标必须是正文下的md/txt');
    const packet=contextPacket(p,unit), draftBytes=fs.readFileSync(safe(root,c.draft.ref));
    if(hash(draftBytes)!==c.draft.sha256 || hash(fs.readFileSync(safe(root,c.manifest.ref)))!==c.manifest.sha256)throw userError('封存稿或原始清单对象已改变',{code:'DRAFT_ADOPTION_MISMATCH'});
    const file=safe(root,input.draft); if(fs.existsSync(file)&&hash(fs.readFileSync(file))!==c.draft.sha256)throw userError('目标正文存在不同字节，不覆盖',{code:'DRAFT_ADOPTION_MISMATCH'});
    const receipt={kind:'existing-draft-adoption',session_id:s.id,unit,draft:input.draft,draft_sha256:c.draft.sha256,manifest_sha256:c.manifest.sha256,origin:c.origin,expected_revision:p.state.revision,source_hashes:packet.source_hashes,source_bindings:packet.source_bindings??{},at:new Date().toISOString(),note:'当前正式上下文用于采纳登记；不声称当前细纲或工具生成于动笔前。原清单保持原字节，审计附件不进入创作来源。'};
    if(c.parent_inventory_acknowledgment)receipt.parent_inventory_acknowledgment=structuredClone(c.parent_inventory_acknowledgment);
    if(c.handoff)receipt.continuation_handoff=structuredClone(c.handoff);
    const ref=`.writer/objects/${crypto.randomUUID()}.json`; atomic(safe(root,ref),receipt,STATE_LIMIT);
    if(!fs.existsSync(file)){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,draftBytes,{flag:'wx'});}
    return {unit,expected_revision:p.state.revision,draft:input.draft,source_hashes:packet.source_hashes,source_bindings:packet.source_bindings??{},summary:'',changes:{characters:{},timeline_append:[],ledger:{}},_adoption:{ref,sha256:hash(fs.readFileSync(safe(root,ref)))},registered:false,_instructions:'这是已有稿采纳的登记草案，不是动笔前模板。实读封存稿及来源，填真实摘要/changes，保存审查报告并添加draft_review，先record-preview再record。不得补造事件或扩写下一章。'};
  },{continuationAction:'adopt'});
}
export function rewind(root, from, expected) {
  integer(from, 'from'); integer(expected, 'expected-revision', 0);
  return withLock(root, () => {
    const p = project(root);
    if (expected !== p.state.revision) fail('追踪修订号已变化');
    if (p.state.schema_version >= 4 && !revisions.info(root)) throw userError('历史修订须在 revision begin 建立的独立区内 rewind，主稿保留到事务提交', { code: 'REVISION_REQUIRED' });
    governance.gate(p, 'revise', from, p.state.units.length);
    const row = p.state.units.find(u => u.unit === from);
    if (!row) fail('from 不在已登记范围');
    const removed = p.state.units.filter(u => u.unit >= from).map(u => ({ unit: u.unit, draft: u.draft, sha256: u.sha256 }));
    const archive = safe(p.root, `.writer/rewind-${p.state.revision}-${crypto.randomUUID()}.json`);
    fs.writeFileSync(archive, JSON.stringify(p.state, null, 2) + '\n', { flag: 'wx', encoding: 'utf8' });
    if (p.state.schema_version >= 3) p.state.revision_scope = { from, through: Math.max(p.state.revision_scope?.through ?? 0, p.state.units.length) };
    p.state.snapshot = p.state.schema_version >= 2 ? journal.restore(p.root, p.state, from) : row.before; p.state.units = p.state.units.filter(u => u.unit < from); p.state.revision++;
    atomic(safe(p.root, '.writer/state.json'), p.state, STATE_LIMIT);
    return { ok: true, revision: p.state.revision, invalidated: removed, backup: path.relative(p.root, archive), note: '正文未删除；后续单元必须重新核对并登记' };
  },{continuationAction:'rewind'});
}
function draftInventory(p) {
  const key = ref => process.platform === 'win32' ? ref.toLowerCase() : ref;
  const registered = new Set(p.state.units.map(u => key(u.draft))), unregistered = [], unsafe = [];
  function visit(ref) {
    for (const entry of fs.readdirSync(safe(p.root, ref), { withFileTypes: true })) {
      const name = `${ref}/${entry.name}`;
      if (entry.isSymbolicLink()) { unsafe.push(name); continue; }
      if (entry.isDirectory()) visit(name);
      else if (entry.isFile() && /\.(md|txt)$/i.test(entry.name) && !registered.has(key(name))) {
        const hint = /^(\d+)(?:[-_.\s]|$)/.exec(entry.name);
        unregistered.push({ draft: name, reason: 'unregistered', ...(hint ? { possible_unit: Number(hint[1]) } : {}), action: '核对是否为新稿、修订留稿或归档；确认后登记，不能直接合并或删除。' });
      }
    }
  }
  visit('正文');
  unregistered.sort((a, b) => a.draft.localeCompare(b.draft, 'zh-CN'));
  return { registered_count: p.state.units.length, unregistered, unsafe_entries: unsafe };
}
function taskView(p, status) {
  const current = revisions.info(p.root), g = status.governance, unit = status.next_unit;
  const active = status.revisions.sessions.filter(s => ['open','editing','prepared','interrupted','conflicted'].includes(s.status));
  const candidates = status.draft_inventory.unregistered.filter(d => d.possible_unit === unit);
  const result = { ok:true, view:'task', read_only:true, title:p.config.title, project:p.root,
    revision:p.state.revision, next_unit:unit, identity:current ? {kind:'revision-workspace',...current} : {kind:'main'},
    governance:g, blockers:[], review_counts:status.review_workflow.counts ?? {},
    drafts:{ candidates:candidates.slice(0,8), omitted:Math.max(0,candidates.length-8), unregistered_count:status.draft_inventory.unregistered.length,
      note:'文件名仅提供候选提示；未自动识别分段是否齐全，也不把旧稿当作可登记正文。' },
    sessions:active.map(s=>({id:s.id,owner:s.owner,status:s.status,scope:s.scope,kind:s.kind??'revision',
      workspace:safe(current?.parent??p.root,`.writer/revisions/${s.id}/workspace`)})),
    note:'从当前文件派生，不保存任务状态；执行前重新核对授权、CAS、来源与令牌。实读和作者决定不能由此视图代替。' };
  const next=(code,action,command,defaults={},requires=[])=>{result.next={code,action,command,defaults,requires};return result;};
  const cmd=(name,args=[],root=p.root)=>invocation(ROOT,name,['--project',root,...args]);
  const allowed=(action,n)=>!g.enabled || (g.authorization.allowed_actions.includes(action)&&g.authorization[action==='revise'?'revise_range':'draft_range']&&n>=g.authorization[action==='revise'?'revise_range':'draft_range'].from&&n<=g.authorization[action==='revise'?'revise_range':'draft_range'].to);
  const pause=()=>{result.blockers.push({code:'ACTION_OUT_OF_SCOPE',unit});return next('confirm-scope','当前阶段或范围不允许此步；先核对作者决定，不自行扩大授权。',cmd('workflow show'));};
  if(current&&!['open','editing','prepared','interrupted','conflicted'].includes(current.status))return next('closed-candidate','此候选已结束，只供回查；回到主稿任务视图核对当前状态，不复用旧令牌写入。',cmd('status',['--view','task'],current.parent));
  if(!current&&active.length){
    result.blockers.push({code:'REVISION_ACTIVE',count:active.length});
    return active.length===1 ? next('inspect-candidate','主稿已有修订；先查看原候选的任务视图，保留原令牌和基线。',cmd('status',['--view','task'],result.sessions[0].workspace),{id:active[0].id})
      : next('select-candidate','存在多个修订候选，按作者任务和所有者选择；不自动选分支或合并。',cmd('revision list'));
  }
  if(status.stale_units.length||status.changed_sources.length){
    const from=Math.min(...status.stale_units,...status.changed_sources.map(x=>x.unit));
    result.blockers.push({code:'CONTEXT_CHANGED',from,stale_units:status.stale_units,changed_sources:status.changed_sources});
    if(current&&!allowed('revise',from))return pause();
    return next('review-drift','旧正文或来源已变；先实读影响范围，再在受保护修订区回退、重登。',cmd(current?'rewind':'revision begin',['--help']),
      {from,through:current?.scope.through??p.state.units.length,expected_revision:p.state.revision},['确认实际影响和授权',current?'原修订令牌':'修订所有者及必要作者证据']);
  }
  if(current&&['prepared','interrupted','conflicted'].includes(current.status))return next('inspect-revision','核对原会话准备或冲突状态；不要重新开工或刷新旧基线。',cmd('revision list',[],current.parent),{id:current.id},['原修订令牌','决定恢复方向或冲突处置']);
  if(current&&current.kind!=='continuation'&&unit>current.scope.through){
    if(current.status==='open'){
      if(!allowed('revise',current.scope.from))return pause();
      return next('start-revision','先实读原稿与影响范围；确认后在本候选回退，正文会保留。',cmd('rewind',['--help']),{from:current.scope.from,expected_revision:p.state.revision},['原修订令牌','实读及确认修订范围']);
    }
    if(current.kind==='continuation-revision')return next('review-local-candidate','限章候选已到范围末尾；完成本地复核，不能发布到主稿。',cmd('revision local-proof',['--help']),{id:current.id},['当前实读报告','原修订令牌']);
    return next('review-revision','范围内登记已完成；复读尾段、处理意见并核对后再准备提交，不把登记完成当作质量通过。',cmd('revision prepare',['--help'],current.parent),{id:current.id},['当前实读报告','原修订令牌']);
  }
  if(current?.kind==='continuation'&&unit>current.append_range.to)return next('continuation-limit','已到限章续写末尾；保留候选并复核，本范围不支持发布或自动续写下一章。',cmd('check'));
  if(!current&&status.impact_pending.length){result.blockers.push({code:'IMPACT_PENDING',items:status.impact_pending});return next('review-impact','先核查来源影响并建立受保护修订，不旁路登记。',cmd('source list'));}
  if(!current&&g.enabled&&g.authorization.allowed_actions.includes('revise')&&g.authorization.revise_range&&g.authorization.revise_range.from<=p.state.units.length){
    if(g.authorization.revise_range.to<p.state.units.length){result.blockers.push({code:'REVISION_TAIL_AUTHORIZATION_REQUIRED',from:g.authorization.revise_range.from,through:p.state.units.length});return next('confirm-revision-tail','当前修订授权未覆盖需要重登的尾段；先确认作者允许的实际范围，不能按提示自动扩大。',cmd('workflow show'));}
    return next('begin-revision','先确认旧章及受影响尾段；在独立候选中修订，不直接改主稿追踪。',cmd('revision begin',['--help']),{from:g.authorization.revise_range.from,through:p.state.units.length,expected_revision:p.state.revision},['作者对实际尾段范围的授权','修订所有者']);
  }
  if(!allowed(governance.unitAction(p,unit),unit)){
    if(!current&&!status.next.plan_exists&&g.enabled&&g.authorization.allowed_actions.includes('plan'))return next('plan-only','当前只进入规划：保存真实细纲并讨论采用，正文仍需另有授权。',cmd('plan',['--help']),{unit},['实际规划内容']);
    return pause();
  }
  if(status.draft_inventory.unsafe_entries.length){result.blockers.push({code:'UNSCANNED_LINK',files:status.draft_inventory.unsafe_entries});return next('inspect-drafts','正文目录有未读取的链接；核对真实文件，不据不完整库存创建或登记新稿。',cmd('check'));}
  if(!status.next.plan_exists)return next('prepare-plan','先实读已有稿件和规划，保存本章真实细纲；不创建占位计划。',cmd('plan',['--help']),{unit,expected_revision:p.state.revision},['本章目标、变化及事件步骤']);
  if(!current&&p.state.draft_relocations&&!p.state.draft_relocations.directories.some(d=>d.from<=unit&&unit<=d.to)){
    result.blockers.push({code:'DRAFT_DIRECTORY_REQUIRED',unit});
    return next('extend-draft-directory','本章超出稳定卷目录范围；先预览空 mapping 并按实际授权扩展未来目录，保留既有范围和正文。',cmd('draft relocate-plan',['--help']),{unit,expected_revision:p.state.revision},['已有目录范围与新卷目录','作者授权的目录契约']);
  }
  result.steps=['读取当前上下文并核对有效细纲','核对已有正文或分段，保留旧稿，必要时按显式分段清单合章','用record-template或replay-input生成机械字段，填写实际变化','record-preview通过后再record；旧输入失效时重新生成并实读核对'];
  result.input_template_command=cmd(current&&current.kind!=='continuation'?'revision replay-input':'record-template',['--unit',unit]);
  result.input_template_requires=current&&current.kind!=='continuation'?['附加 --revision-token，并使用原会话令牌；此视图不返回令牌','先完成当前正文修改，再取replay-input；之后改正文须重新取草案','填写replay_review：实际报告、reviewer及summary/characters/timeline/ledger/evidence/downstream六项复核']:['填入实际摘要和变化；模板不代表已完成实读'];
  return next(current?'resume-replay':candidates.length?'inspect-existing-draft':'read-context',current?'从当前候选的下一登记章恢复；先读上下文，再取当前模板并核对旧登记差量，不能直接重放旧输入。':candidates.length?'发现本章未登记候选；先核对正文/分段和版本，避免重复写稿。':'读取本章上下文后再开始授权创作。',cmd('context',['--unit',unit]),{unit,expected_revision:p.state.revision},['实际读稿','当前来源绑定',...(current?['原修订令牌']:[])]);
}
export function check(root) {
  const p = project(root), findings = [];
  for (const impact of sources.pending(p)) findings.push({ severity: 'error', code: 'IMPACT_PENDING', id: impact.id, from: impact.from, through: impact.through });
  if (p.state.schema_version >= 2) journal.verify(p.root, p.state);
  for (const unit of drift(p)) findings.push({ severity: 'error', code: 'SOURCE_CHANGED', unit });
  for (const change of changedSources(p)) findings.push({ severity: 'error', code: 'CONTEXT_SOURCE_CHANGED', ...change });
  for (const u of p.state.units) {
    if (!fs.existsSync(safe(p.root, u.draft))) continue;
    const content = text(safe(p.root, u.draft));
    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/\[待补充\]|\[TODO\]|<待填写>/.test(line)) findings.push({ severity: 'error', code: 'UNFINISHED', unit: u.unit, line: index + 1 });
      if (p.config.kind === 'history' && /(?:(?<![A-Za-z0-9+.-])[A-Za-z]:[\\/]|事实卡编号|本地文献编号)/.test(line)) findings.push({ severity: 'warning', code: 'INTERNAL_REFERENCE', unit: u.unit, line: index + 1 });
    });
  }
  const inventory = draftInventory(p);
  for (const item of inventory.unregistered) findings.push({ severity: 'warning', code: 'UNREGISTERED_DRAFT', draft: item.draft, message: '该正文未登记，不会纳入导出；请核对用途。' });
  for (const draft of inventory.unsafe_entries) findings.push({ severity: 'warning', code: 'UNSCANNED_LINK', draft, message: '未读取链接内容，不会自动导出。' });
  return { ok: !findings.some(f => f.severity === 'error'), scope: 'mechanical-only', literary_quality: 'unreviewed', units: p.state.units.length, revision: p.state.revision, findings, draft_inventory: inventory,
    ...(p.state.schema_version >= 2 ? { rolling_review: longform.reviewStatus(p) } : {}) };
}
export function exportWork(root, target) {
  const p = project(root); fresh(p);
  const report = check(root);
  if (!report.ok || !p.state.units.length) throw userError('没有可导出的已登记草稿，或机械检查存在错误', { code: 'EXPORT_NOT_READY', next_action: '先运行 check 查看阻断与未登记正文；完成必要登记后再导出。', next_command: invocation(ROOT, 'check', ['--project', p.root]) });
  target = path.resolve(target);
  if (inside(p.root, target)) fail('导出目录必须在作品目录外，避免混入下一轮输入');
  if (fs.existsSync(target)) fail('导出目录已存在，不覆盖');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const staging = path.join(path.dirname(target), `.ai-writer-export-${crypto.randomUUID()}`);
  fs.mkdirSync(staging);
  try {
    const chapters = p.state.units.map(u => text(safe(p.root, u.draft)).trim());
    const manuscript = chapters.join('\n\n---\n\n') + '\n';
    fs.writeFileSync(path.join(staging, 'manuscript.md'), manuscript, 'utf8');
    const manifest = { title: p.config.title, kind: p.config.kind, revision: p.state.revision, status: 'draft-export', quality_review: 'required',
      included_units: p.state.units.map(u => u.unit), excluded_drafts: report.draft_inventory.unregistered, warnings: report.findings.filter(f => f.severity === 'warning'),
      sha256: hash(Buffer.from(manuscript)), units: p.state.units.map(u => ({ unit: u.unit, draft: u.draft, sha256: u.sha256, source_hashes: u.source_hashes })) };
    fs.writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    promoteDirectory(staging, target);
    return { ok: true, output: target, ...manifest };
  } catch (e) { removeStaging(staging, path.dirname(target), '.ai-writer-export-'); throw e; }
}
const journal = createJournal({ safe, json, hash, atomic, stateLimit: STATE_LIMIT });
const governance = createGovernance({ project, safe, json, text, hash, atomic, withLock, fresh, string, strings, integer, object, stateLimit: STATE_LIMIT, journal, resolveDraft: (p,ref) => relocation.resolve(p,ref), sessionScope: p => revisions.info(p.root)?.scope,sessionInfo:p=>revisions.info(p.root) });
const longform = createLongform({ project, safe, json, text, hash, atomic, withLock, fresh, string, strings, integer, fail, object, reportLimit:LIMIT, registerReview:(...args)=>reviewWorkflow.register(...args),
  resolveDraft:(p,ref)=>relocation.resolve(p,ref),
  resolveSource: (p, ref, unit) => sources.resolve(p, ref, unit), revisionInfo: root => revisions.info(root),
  guard: (p, action, from, to) => governance.gate(p, action === 'write' ? governance.unitAction(p, from) : action, from, to) });
const revisions = createRevisions({ project, safe, json, text, hash, atomic, withLock, fresh, string, integer, stateLimit: STATE_LIMIT,
  gate: (...args) => governance.gate(...args), writeEvidence: (...args) => governance.writeEvidence(...args), journal,
  runtimeFiles: runtimeFilesFor(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))), toolRoot: ROOT, getToken: () => revisionAccessToken, reviewStatus: p => longform.reviewStatus(p, true), inspectIntegrity: p => ({ stale_units: drift(p), changed_sources: changedSources(p) }),initProject,promoteDirectory,continuationPacket:contextPacket,setWorkflow:(...args)=>governance.setWorkflow(...args) });
const toolUpdates = createToolUpdates({project,safe,json,hash,withLock,fresh,stateLimit:STATE_LIMIT,revisions,toolRoot:ROOT,gate:(...args)=>governance.gate(...args),inspectReadonly:root=>{
  if(readonlyTransactionRoot)fail('事务只读检查不可重入');readonlyTransactionRoot=fs.realpathSync(root);
  try{const result=check(root);if(!result.ok)throw userError('更新后作品一致性检查失败',{code:'TOOL_VALIDATION_FAILED',check:result});return [{kind:'in-place-readonly',check:result}];}finally{readonlyTransactionRoot=undefined;}
}});
const sources = createSources({ project, safe, json, text, hash, atomic, withLock, string, integer, object, stateLimit: STATE_LIMIT,
  resolveDraft:(p,ref)=>relocation.resolve(p,ref),
  gate: (...args) => governance.gate(...args), writeEvidence: (...args) => governance.writeEvidence(...args), revisionInfo: root => revisions.info(root) });
const reviewWorkflow=createReviewWorkflow({project,safe,json,text,hash,atomic,withLock,fresh,string,strings,integer,object,stateLimit:STATE_LIMIT,
  resolveDraft:(p,ref)=>relocation.resolve(p,ref),equivalentDraft:(p,a,b)=>relocation.equivalent(p,a,b),
  gate:(...args)=>governance.gate(...args),writeEvidence:(...args)=>governance.writeEvidence(...args),reviewData:(...args)=>longform.reviewData(...args),
  reviewStatus:(...args)=>longform.reviewStatus(...args),dependency:(...args)=>longform.dependency(...args),revisionInfo:root=>revisions.info(root),publication:(...args)=>revisions.publication(...args),localRevisionProof:(...args)=>revisions.localRevisionProof(...args),journal});
const styleScan = createStyleTools({ project, safe, text, hash, string });
const relocation=createRelocation({project,safe,json,hash,atomic,withLock,fresh,revisions,stateLimit:STATE_LIMIT,toolRoot:ROOT,gate:(...a)=>governance.gate(...a),writeEvidence:(...a)=>governance.writeEvidence(...a)});
export function enableLong(root, expected) {
  integer(expected, 'expected-revision', 0);
  return withLock(root, () => {
    const p = project(root); fresh(p);
    governance.gate(p, 'plan');
    if (p.state.revision !== expected) fail('追踪修订号已变化');
    return journal.migrate(p.root, p);
  });
}
export function longEnablePreview(root){
  const p=project(root),state=p.state;let journalBytes=0;
  if(state.schema_version>=2)journal.verify(p.root,state);
  else {let current=state.units[0]?.before??state.snapshot;for(const row of state.units){if(JSON.stringify(current)!==JSON.stringify(row.before))fail('旧快照链不一致，不能迁移');journalBytes+=Buffer.byteLength(JSON.stringify({schema_version:1,patch:delta(row.before,row.after)},null,2)+'\n');current=row.after;}if(JSON.stringify(current)!==JSON.stringify(state.snapshot))fail('旧事实终态不一致');}
  return {ok:true,scope:'read-only-migration-preview',revision:state.revision,schema_version:state.schema_version,already_enabled:state.schema_version===2||Boolean(state.long_form),units:state.units.length,
    state_sha256:hash(fs.readFileSync(safe(p.root,'.writer/state.json'))),snapshot_sha256:hash(JSON.stringify(state.snapshot)),current_state_bytes:fs.statSync(safe(p.root,'.writer/state.json')).size,estimated_new_journal_bytes:journalBytes,
    stale_units:drift(p),changed_sources:changedSources(p),note:'不创建备份或迁移；实际long-enable须作者授权、当前revision及完整来源校验。只改变追踪表达，不补造文学阅读。'};
}
function outputDraft(root,out,produce){
  if(out===undefined)return produce();
  return withLock(root,()=>{if(!/^\.writer\/drafts\/[A-Za-z0-9\u3400-\u9fff_-]+\.json$/.test(out))fail('--out只能是.writer/drafts/下的新JSON可读入口');const target=safe(root,out);if(fs.existsSync(target))fail('输出文件已存在，不覆盖旧context/登记草案');const value=produce();fs.mkdirSync(safe(root,'.writer/drafts'),{recursive:true});atomic(target,value,STATE_LIMIT);return {...value,output:out};},{continuationAction:'output'});
}
function doctor(target) {
  const work = target === undefined ? null : project(target);
  const revision = work ? revisions.info(work.root) : null;
  // Revision workspaces intentionally omit the runtime and package resources.
  // Their validated marker identifies the parent whose installed package they use.
  const resourceProjectRoot = revision?.parent ?? work?.root ?? null;
  const toolRoot = resourceProjectRoot ? path.join(resourceProjectRoot, '.writer/tool') : ROOT;
  let skillRoot = resourceProjectRoot ? path.join(resourceProjectRoot, '.agents/skills') : SKILL_ROOT;
  let contentRoot = resourceProjectRoot ?? CONTENT_ROOT;
  const errors = [], warnings = [], packageFile = path.join(toolRoot, 'package.json');
  const packageData = fs.existsSync(packageFile) ? json(packageFile) : null;
  const version = packageData?.version ?? null;
  const ownedResources = currentProtocol(version);
  if(ownedResources) {skillRoot=path.join(toolRoot,'.agents/skills');contentRoot=toolRoot;}
  if (!version) errors.push('缺少工具版本 package.json');
  for (const name of SKILLS) if (!fs.existsSync(path.join(skillRoot, name, 'SKILL.md'))) errors.push(`缺少 skill ${name}`);
  const legacy = typeof version === 'string' && /^0\.[12]\./.test(version);
  if (legacy) warnings.push('这是旧版作品工具；可从当前主项目显式传作品路径操作，或备份后完整升级随附工具与手册。');
  if (!legacy) for (const name of WORK_GUIDES.filter(name => ownedResources || (name==='tool-updates.md'?false:name==='review-and-registration.md'?version?.startsWith('0.6.'):name!=='revision-and-sources.md'||/^0\.[56]\./.test(version??'')))) if (!fs.existsSync(path.join(contentRoot, 'docs', name))) errors.push(`缺少用户文档 ${name}`);
  if (!legacy) for (const ref of attributionFiles(packageData)) if (!fs.existsSync(path.join(contentRoot, ref))) errors.push(`缺少来源或许可资料 ${ref}`);
  if(resourceProjectRoot&&ownedResources) for(const ref of WORK_ATTRIBUTION) if(!fs.existsSync(path.join(resourceProjectRoot,ref))) warnings.push(`作品根缺少原来源或许可副本 ${ref}；随附包仍保留原文`);
  const modules = ownedResources ? runtimeFilesFor(packageData).filter(ref=>ref.startsWith('lib/')&&(ref!=='lib/relocation.mjs'||packageData?.aiWriter?.draftRelocationProtocol===1)).map(ref=>path.basename(ref)) : version?.startsWith('0.1.') ? ['workspace.mjs'] : legacy ? ['workspace.mjs', 'journal.mjs', 'longform.mjs'] : ['workspace.mjs', 'journal.mjs', 'longform.mjs', 'help.mjs', 'style.mjs', ...(/^0\.[456]\./.test(version ?? '') ? ['governance.mjs', 'tool-build.mjs'] : []), ...(/^0\.[56]\./.test(version??'') ? ['sources.mjs', 'revisions.mjs'] : []), ...(version?.startsWith('0.6.')?['review-workflow.mjs']:[])];
  for (const name of modules) if (!fs.existsSync(path.join(toolRoot, 'lib', name))) errors.push(`缺少工具模块 ${name}`);
  const embedded = path.basename(path.dirname(toolRoot)) === '.writer';
  const engine = fs.existsSync(path.join(toolRoot, 'vendor/story-gate-studio/scripts/story-gate.js'));
  if (!embedded && !engine) errors.push('缺少 story-gate-studio 引擎');
  const build = identifyBuild(toolRoot);
  if (!build.ok) errors.push('构建文件缺失或与初始清单不同；查看 tool identify 的 missing/mismatches，不会自动更新');
  const installed = work?.state.tool_control?.installed;
  if (installed && (installed.runtime_id !== build.runtime_id || installed.source_content_id !== build.observed_content_id)) errors.push('随附完整内容与已安装代次不符；重建清单不能追认资源变化，从外部入口核对原版');
  if (work && !build.supported_state_schemas.includes(work.state.schema_version)) errors.push(`随附工具版本/清单未声明支持当前 state schema ${work.state.schema_version}；从新主项目入口操作。本批不自动更新随附工具，不要手改 state 或只复制 CLI。`);
  let revisionContext = null;
  if (revision) {
    const bound = revisions.list(revision.parent).sessions.find(s => s.id === revision.id)?.build_id ?? null;
    revisionContext = { ...revision, resource_policy: 'parent-installed-package', bound_build_id: bound, execution_build_id: revisions.loadedBuild, build_matches: bound === revisions.loadedBuild };
    if (!revisionContext.build_matches) errors.push('当前执行构建与修订会话绑定不同；保留候选，使用原绑定入口或按新基线另建会话。不要向修订区复制工具或改写构建标识。');
  }
  return { ok: !errors.length, node: process.version, tool_version: version, tool_root: toolRoot, project_root: work?.root ?? null, resource_project_root: resourceProjectRoot,
    skill_root: skillRoot, content_root: contentRoot, project_skill_root: resourceProjectRoot ? path.join(resourceProjectRoot, '.agents/skills') : null,
    resource_note: 'skill_root和content_root是本次实际校验的资源目录；恢复工具流程时读取其中当前版本说明，作品根作者规则与定制技能仍需遵守，更新不自动替换它们。',
    revision_context: revisionContext, build, skills: SKILLS.length, engine: engine ? 'bundled' : 'optional-in-workspace-copy', errors, warnings };
}
const backupService = createBackupService({safe,guard(root){
  revisions.guardLoaded();const p=project(root);toolUpdates.guard(root);
  fresh(p);
  if(fs.existsSync(safe(root,'.writer/import.json'))){const imported=json(safe(root,'.writer/import.json'),STATE_LIMIT);if(!Array.isArray(imported.sources)||imported.sources.some(row=>!Number.isSafeInteger(row.unit)||row.unit>p.state.units.length))throw userError('导入尚未完成或清单损坏，不能声明独立自动备份', {code:'BACKUP_IMPORT_INCOMPLETE'});}
  if(revisions.info(root)||revisions.list(root).sessions.some(s=>['open','editing','prepared','interrupted','conflicted'].includes(s.status)))throw userError('存在活跃修订，自动备份仅支持无修订的独立作品', {code:'BACKUP_REVISION_ACTIVE'});
  const build=identifyBuild(ROOT);if(!build.ok)throw userError('执行构建损坏，停止备份', {code:'BACKUP_BUILD_INVALID'});
  return {...p,backup_execution:{runtime_id:build.runtime_id,content_id:build.observed_content_id}};
}});

export const materialView = createMaterialView({
  context, recordTemplate, replayInput,
  capture(root) {
    revisions.guardLoaded();
    const p = project(root);
    if (fs.existsSync(safe(root, '.writer/write.lock'))) throw userError('作品存在写锁，停止材料准备；不自动抢锁', { code: 'MATERIAL_SOURCE_BUSY' });
    const build = identifyBuild(ROOT);
    if (!build.ok) throw userError('执行工具内容不完整或发生变化', { code: 'MATERIAL_BUILD_INVALID' });
    const inventory = inventoryProject(p.root);
    return { basis: { project_id: p.config.project_id ?? p.state.project_id ?? null,
      project_root: p.root, state_sha256: hash(fs.readFileSync(safe(p.root, '.writer/state.json'))),
      revision: p.state.revision, generation: p.state.tool_control?.generation ?? null,
      runtime_id: build.runtime_id, content_id: build.observed_content_id }, inventory };
  }
});

export function main(argv) {
  const [command, ...rest] = argv;
  const grouped = ['drama', 'backup', 'task', 'draft', 'governance', 'workflow', 'decision', 'tool', 'protection', 'source', 'revision', 'review-workflow', 'review-issues'].includes(command), action = grouped && rest[0] && !rest[0].startsWith('--') ? rest[0] : undefined;
  const args = action ? rest.slice(1) : rest;
  const version = json(path.join(ROOT, 'package.json')).version;
  if (!command || command === '--help') return { ok: true, help: help(ROOT, version) };
  if (command === 'help') {
    let topic; const options = {};
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (!arg.startsWith('--')) {
        if (topic !== undefined) fail('help 只接受一个命令名');
        topic = arg; continue;
      }
      const key = arg.slice(2), value = args[i + 1];
      if (!['project', 'revision-token'].includes(key) || Object.hasOwn(options, key) || value === undefined || value.startsWith('--')) fail(`无效、重复或缺值参数：${arg}`);
      options[key] = value; i++;
    }
    return { ok: true, help: help(ROOT, version, topic) };
  }
  if (command === 'gate') {
    const script = path.join(ROOT, 'vendor/story-gate-studio/scripts/story-gate.js');
    if (!fs.existsSync(script)) fail('作品随附轻量工具不含原质量引擎，请从 ai-writer 项目根调用 gate');
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * LIMIT });
    if (result.error) throw result.error;
    return { ok: result.status === 0, exit_code: result.status, output: result.stdout, error: result.stderr };
  }
  const allowed = Object.fromEntries(Object.entries(COMMANDS).map(([key, value]) => [key, [...value.flags, 'revision-token']]));
  if (!Object.hasOwn(allowed, command)) fail(`未知命令：${command}`);
  const helpCount = args.filter(arg => arg === '--help').length;
  if (helpCount > 1) fail('重复参数：--help');
  const parameters = args.filter(arg => arg !== '--help');
  const options = {};
  for (let i = 0; i < parameters.length; i += 2) {
    const key = parameters[i].replace(/^--/, '');
    if (!parameters[i].startsWith('--') || !allowed[command].includes(key) || Object.hasOwn(options, key) || parameters[i + 1] === undefined || parameters[i + 1].startsWith('--')) fail(`无效、重复或缺值参数：${parameters[i]}`);
    options[key] = parameters[i + 1];
  }
  if (helpCount) return { ok: true, help: help(ROOT, version, command) };
  revisionAccessToken = options['revision-token'];
  const req = key => options[key] ?? fail(`缺少 --${key}`);
  const workRoot = () => options.project ?? (fs.existsSync(path.join(process.cwd(), 'writer.json')) ? process.cwd() : fail('缺少 --project；请提供作品目录，或在含 writer.json 的作品目录中运行'));
  switch (command) {
    case 'drama': return dramaCommand(action, options, {
      root: ROOT, safe, promoteDirectory, removeStaging, consumedFile: sources.consumedFile,
      project(root) {
        const p = project(root);
        toolUpdates.guard(p.root);
        if (fs.existsSync(safe(p.root, '.writer/write.lock'))) throw userError('作品正在写入，请稍后再核对来源', { code: 'DRAMA_BUSY' });
        return p;
      }
    });
    case 'backup': {
      if(!['inspect','create'].includes(action))fail('backup仅支持inspect/create；本候选不提供自动恢复或升级');
      return backupService[action](workRoot(),json(req('input'),STATE_LIMIT));
    }
    case 'task': {
      if (action !== 'materials') fail('task 仅支持 materials，只返回材料，不创建输出目录');
      return materialView(workRoot(), Number(req('unit')), { mode: options.mode ?? 'draft', budget: Number(options['max-chars'] ?? 40000) });
    }
    case 'draft': {
      if(action==='relocate-plan')return relocation.plan(workRoot(),json(req('input')));
      if(action==='relocate')return relocation.relocate(workRoot(),json(req('input')));
      if(action==='relocations')return relocation.list(workRoot());
      if(action==='relocate-recover')return relocation.recover(workRoot(),json(req('input')));
      fail('draft 支持 relocate-plan/relocate/relocations/relocate-recover');break;
    }
    case 'init': {if(options.mode&&!['long','standard'].includes(options.mode))fail('--mode须long或standard');return initProject(req('path'), req('kind'), req('title'),{longForm:options.mode==='long'});}
    case 'doctor': return doctor(options.project);
    case 'protection': {
      if (action === 'preview') return revisions.preview(workRoot());
      if (action === 'enable') return revisions.enable(workRoot(), json(req('input')));
      fail('protection 仅支持 preview/enable'); break;
    }
    case 'source': {
      if (action === 'list') return sources.list(workRoot(), options.unit ? Number(options.unit) : undefined);
      if (['freeze', 'impact', 'publish', 'bind', 'stage', 'cancel'].includes(action)) return sources[action](workRoot(), json(req('input')));
      fail('source 仅支持 list/freeze/impact/bind/publish/stage/cancel'); break;
    }
    case 'revision': {
      if(action==='continue')return revisions.continueCandidate(workRoot(),json(req('input')));
      if(action==='continue-repair')return revisions.repairContinuation(workRoot(),json(req('input')));
      if(action==='continue-revise')return revisions.reviseContinuation(workRoot(),json(req('input')));
      if(action==='local-proof')return revisions.createLocalProof(workRoot(),json(req('input')));
      if(action==='adopt')return adoptContinuation(workRoot(),json(req('input')));
      if (action === 'list') return revisions.list(workRoot());
      if (action === 'replay-input') return outputDraft(workRoot(),options.out,()=>replayInput(workRoot(),Number(req('unit'))));
      if (['begin', 'resume', 'abort', 'transfer', 'prepare', 'commit', 'recover', 'unlock'].includes(action)) return revisions[action](workRoot(), json(req('input')));
      fail('revision 仅支持 list/begin/continue/continue-repair/continue-revise/local-proof/adopt/resume/abort/transfer/prepare/commit/recover/unlock/replay-input'); break;
    }
    case 'review-workflow': {if(action==='preview')return reviewWorkflow.preview(workRoot());if(action==='enable')return reviewWorkflow.enable(workRoot(),json(req('input')));fail('review-workflow仅支持preview/enable');break;}
    case 'review-issues': {if(action==='list')return reviewWorkflow.list(workRoot(),true,options.id);if(['resolve','apply','verify','acknowledge'].includes(action))return reviewWorkflow[action](workRoot(),json(req('input')));fail('review-issues仅支持list/resolve/apply/verify/acknowledge');break;}
    case 'review-template': return outputDraft(workRoot(),options.out,()=>reviewWorkflow.template(workRoot(),Number(req('from')),Number(req('to'))));
    case 'governance': {
      if (action === 'preview') return governance.preview(workRoot());
      if (action === 'migrate') return governance.migrate(workRoot(), json(req('input')));
      fail('governance 只支持 preview/migrate'); break;
    }
    case 'workflow': {
      if (action === 'show') { const p = project(workRoot()); return { ok: true, revision: p.state.revision, workflow: p.state.schema_version >= 3 ? structuredClone(p.state.governance) : null, governance: governance.view(p) }; }
      if (action === 'set') return governance.setWorkflow(workRoot(), json(req('input')));
      fail('workflow 只支持 show/set'); break;
    }
    case 'decision': {
      if (action === 'set') return governance.decision(workRoot(), json(req('input')));
      const p = project(workRoot()); governance.requireEnabled(p);
      if (action === 'current') { const unit = integer(Number(options.unit ?? p.state.units.length + 1), 'unit'); return { ok: true, revision: p.state.revision, unit, decisions: governance.view(p, unit).decisions }; }
      if (action === 'list') return { ok: true, revision: p.state.revision, decisions: p.state.decisions, history: p.state.governance_events };
      fail('decision 只支持 current/list/set'); break;
    }
    case 'tool': {
      if (action === 'prepare-update') return unavailableUpgradePreparation();
      const current = options.project ?? ROOT;
      if (action === 'identify') {
        if (!revisions.info(current)) return identifyBuild(current);
        const report = doctor(current);
        return { ...report.build, ok: report.ok, project_root: report.project_root,
          resource_project_root: report.resource_project_root, revision_context: report.revision_context,
          errors: report.errors, warnings: report.warnings,
          ...(!report.ok ? { next_action: '保留候选，核对父作品实际安装包及原会话绑定；使用原绑定入口或按新基线另建会话，不向修订区复制工具或改写绑定。' } : {}) };
      }
      if (action === 'compare') return compareBuilds(current, req('other'));
      if(action==='update-plan') return toolUpdates.plan(workRoot(),options.input?json(options.input):{source:req('source')});
      if(action==='enable') return toolUpdates.enable(workRoot(),json(req('input')));
      if(action==='undo-enable') return toolUpdates.undoEnable(workRoot(),json(req('input')));
      if(action==='update') return toolUpdates.update(workRoot(),json(req('input')));
      if(action==='recover') return toolUpdates.recover(workRoot(),json(req('input')));
      if(action==='updates') return toolUpdates.list(workRoot());
      fail('tool 支持 identify/compare/update-plan/enable/undo-enable/update/updates/recover'); break;
    }
    case 'plan': return savePlan(workRoot(), json(req('input')));
    case 'context': return outputDraft(workRoot(),options.out,()=>context(workRoot(), options.purpose === 'discussion' ? undefined : Number(req('unit')), Number(options['max-chars'] ?? 40000), options.purpose ?? 'draft'));
    case 'record': return record(workRoot(), json(req('input')));
    case 'assemble': return assemble(workRoot(),json(req('input')));
    case 'record-template': return outputDraft(workRoot(),options.out,()=>recordTemplate(workRoot(), Number(req('unit')), options.draft));
    case 'record-preview': return outputDraft(workRoot(),options.out,()=>recordPreview(workRoot(),json(req('input'))));
    case 'long-enable-preview': return longEnablePreview(workRoot());
    case 'status': {
      if(options.view&&!['task','compact','full'].includes(options.view))fail('view 必须是 task、compact 或 full');
      let p;
      try { p=project(workRoot()); } catch(error) {
        if(options.view!=='task'||!['TRANSACTION_PENDING','TOOL_UPDATE_PENDING'].includes(error.code))throw error;
        const tool=error.code==='TOOL_UPDATE_PENDING', recoveryRoot=revisions.info(workRoot())?.parent??workRoot();
        return {ok:true,view:'task',read_only:true,recovery_only:true,can_write:false,blockers:[{code:error.code,transactions:error.transactions}],
          next:{code:'recover-transaction',action:'普通读写已暂停；先查看未完成事务，再携原凭据明确选择恢复或回滚。此视图不读取可变业务状态。',command:invocation(ROOT,tool?'tool updates':error.transactions?.some(t=>t.kind==='draft-relocation')?'draft relocations':'revision list',['--project',recoveryRoot]),requires:['原凭据','明确恢复方向','作者恢复证据及遗留锁实际哈希（若有）']}};
      }
      const view = options.view ?? (p.state.schema_version >= 2 ? 'compact' : 'full');
      const stale = drift(p), changed = changedSources(p), inventory = draftInventory(p), unit = p.state.units.length + 1;
      const affected = [...stale, ...changed.map(row => row.unit)], planExists = fs.existsSync(safe(p.root, `大纲/单元/${id(unit)}.json`));
      const recovery = affected.length ? driftRecovery(p, Math.min(...affected)) : null;
      let next = recovery ? { action: recovery.action, command: recovery.command }
        : { action: planExists ? '先核对未登记正文，再读取下一单元上下文' : '先准备下一单元细纲；已有正文时先实读再建立细纲', command: invocation(ROOT, planExists ? 'context' : 'plan', planExists ? ['--project', p.root, '--unit', unit] : ['--help']) };
      const governed = governance.view(p, unit);
      const revisionState = revisions.list(p.root), impacts = sources.pendingSummary(p);
      if (governed.enabled) {
        const a = governed.authorization, action = governance.unitAction(p, unit), r = action === 'revise' ? a.revise_range : a.draft_range;
        if (!a.allowed_actions.includes(action) || !r || unit < r.from || unit > r.to) next = { action: governed.stage === 'trial' && a.draft_range && unit > a.draft_range.to ? `试写范围已到，先复盘：${governed.task}` : governed.task,
          command: a.allowed_actions.includes('discuss') ? invocation(ROOT, 'context', ['--project', p.root, '--purpose', 'discussion']) : invocation(ROOT, 'workflow show', ['--project', p.root]) };
      }
      if (revisionState.sessions.some(s => ['open', 'editing', 'prepared', 'interrupted', 'conflicted'].includes(s.status)) || impacts.length) next = { action: '先恢复活跃修订或处理待修订影响，保留双方候选；不旁路登记', command: invocation(ROOT, 'revision list', ['--project', p.root]) };
      const status = { ok: true, title: p.config.title, kind: p.config.kind, revision: p.state.revision, schema_version: p.state.schema_version, governance: governed,
        next_unit: unit, stale_units: stale, changed_sources: changed, impact_pending: impacts, revisions: revisionState, review_workflow:reviewWorkflow.list(p.root,false), tool_control:p.state.tool_control??null,
        long_form:{enabled:p.state.schema_version===2||Boolean(p.state.long_form),suggestion:p.config.kind==='novel'&&!p.state.long_form&&p.state.schema_version!==2?'跨卷或长篇创作先long-enable-preview，再按已授权范围启用、组织分卷与滚动细纲':'按现有文体与篇幅组织计划'}, view, draft_inventory: inventory, next: { unit, plan_exists: planExists, ...next },
        ...(view === 'full' ? { snapshot: p.state.snapshot } : { current: { character_count: Object.keys(p.state.snapshot.characters).length,
          ledger_count: Object.keys(p.state.snapshot.ledger ?? {}).length, recent: p.state.units.slice(-3).map(u => ({ unit: u.unit, summary: u.summary })), timeline_tail: p.state.snapshot.timeline.slice(-6) } }) };
      if(view==='task')return taskView(p,status);
      return {...status,task_view_command:invocation(ROOT,'status',['--project',p.root,'--view','task'])};
    }
    case 'check': return check(workRoot());
    case 'rewind': return rewind(workRoot(), Number(req('from')), Number(req('expected-revision')));
    case 'export': return exportWork(workRoot(), req('out'));
    case 'long-enable': return enableLong(workRoot(), Number(req('expected-revision')));
    case 'volume': return longform.saveVolume(workRoot(), json(req('input')));
    case 'outline': { const p = project(workRoot()); return { ok: true, ...(options.unit ? longform.outline(p, integer(Number(options.unit), 'unit')) : { next_unit: p.state.units.length + 1, next: longform.outline(p, p.state.units.length + 1) }) }; }
    case 'recall': return longform.recall(workRoot(), req('query'), Number(options.limit ?? 20));
    case 'review': return longform.review(workRoot(), json(req('input')));
    case 'import-index': return longform.importIndex(workRoot(), json(req('input')));
    case 'import-status': return longform.importStatus(workRoot());
    case 'import-next': return longform.importNext(workRoot());
    case 'import-relink': return longform.importRelink(workRoot(), json(req('input')), Number(req('expected-revision')));
    case 'style-scan': return options.out ? withLock(workRoot(), () => styleScan(workRoot(), req('draft'), options.out),{continuationAction:'review'}) : styleScan(workRoot(), req('draft'));
  }
}
