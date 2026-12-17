import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { cleanKeys } from './journal.mjs';
import { userError } from './help.mjs';
import { digest, fingerprint, inspectDrama, inspectStructure, fields, string, requirePlan } from './drama-plan.mjs';
import { inspectDialogue, proposeRepair } from './drama-dialogue.mjs';
import { shotHashes, comparePlans, retimePreview, planMarkdown, reviewMarkdown } from './drama-report.mjs';

const encode = obj => JSON.stringify(obj, null, 2) + '\n';
const limit = 8 * 1024 * 1024;
const revisionFormat = 'short-drama-revision/1';
const reviewFormat = 'short-drama-review/1';
const bundleFiles = ['plan.json', 'plan.md', 'review.md'];
function ensure(condition, message, code = 'DRAMA_INPUT') {
  if (!condition) throw userError(message, { code });
}

// Only command-line paths and verified registration references are read.
// In particular, a plan's free-text descriptions never authorize another read.
function ordinary(file, directory = false) {
  const full = path.resolve(file);
  ensure(process.platform !== 'win32' || !full.startsWith('\\\\'), '离线计划仅接受本机路径');
  let dir = path.parse(full).root;
  for (const part of full.slice(dir.length).split(path.sep).filter(Boolean)) {
    dir = path.join(dir, part);
    ensure(!fs.lstatSync(dir).isSymbolicLink(), '请用本地普通路径：' + dir);
  }
  const stat = fs.statSync(full);
  ensure(directory ? stat.isDirectory() : stat.isFile() && stat.size <= limit,
    '需要普通目录或不超过 8 MiB 的文件：' + full);
  return full;
}

function decode(data, file) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
  catch {
    throw userError('请将文件保存为 UTF-8：' + file, { code: 'DRAMA_ENCODING', file });
  }
}

function inputs() {
  const watched = new Map();
  function bytes(file) {
    const full = ordinary(file);
    const data = fs.readFileSync(full);
    if (!watched.has(full)) watched.set(full, digest(data));
    return data;
  }
  function json(file) {
    const text = decode(bytes(file), file);
    let data;
    try { data = JSON.parse(text); }
    catch (e) { throw userError('JSON 格式错误：' + file + ' ' + e.message, { code: 'INVALID_JSON', file }); }
    cleanKeys(data);
    return data;
  }
  function verify() {
    for (const [full, value] of watched) {
      ensure(digest(bytes(full)) === value, '读取期间文件已更改，请重新核对：' + full, 'DRAMA_CHANGED');
    }
  }
  return { json, bytes, verify };
}

function registered(api, root, unit, scene) {
  const p = api.project(ordinary(root, true));
  ensure(['screenplay', 'novel'].includes(p.config.kind), '仅支持已登记的剧本或经授权的小说改编来源');
  ensure(p.state.project_id, '旧作品缺少稳定作品编号，保留原稿，改用独立的原文文件');
  const row = p.state.units[unit - 1];
  ensure(Number.isSafeInteger(unit) && row?.unit === unit, '未找到已登记的来源单元');
  const settings = Object.entries(row.source_hashes ?? {}).filter(([ref]) => ref.startsWith('设定/'));
  const source = { type: p.config.kind, project_id: p.state.project_id, unit, scene,
    file: row.draft, sha256: row.sha256, setting_refs: Object.fromEntries(settings) };
  const changes = [];
  function check(file, ref, expected) {
    if (!fs.existsSync(file) || digest(fs.readFileSync(ordinary(file))) !== expected) changes.push(ref);
  }
  const file = api.safe(p.root, row.draft);
  check(file, row.draft, row.sha256);
  for (const [ref, expected] of settings) check(api.consumedFile(p, row, ref, expected), ref, expected);
  return { source, file, changes };
}

function bindSource(plan, options, api, files, report) {
  const src = plan.source;
  const changes = [];
  let file;
  if (options.project) {
    ensure(src.project_id && Number.isSafeInteger(src.unit), '请先按登记单元取得来源，不能按标题匹配');
    const observed = registered(api, options.project, src.unit, src.scene);
    if (!equal(observed.source, src)) changes.push('source');
    changes.push(...observed.changes);
    file = observed.file;
  } else if (options.source) {
    ensure(!src.project_id && !Object.keys(src.setting_refs ?? {}).length, '已登记来源请用 --project 核对，不以单文件替代');
    ensure(src.sha256, '原计划没有文件指纹，不能自动补录。请先用 drama source 核对');
    file = options.source;
    if (path.basename(file) !== path.posix.basename(src.file)) changes.push('source.file');
  }
  if (file && !fs.existsSync(file)) {
    changes.push(src.file);
  } else if (file) {
    const data = files.bytes(file);
    if (digest(data) !== src.sha256) changes.push(src.file);
    if (!changes.length) {
      const lines = decode(data, file).split(/\r?\n/);
      for (const a of plan.anchors ?? []) {
        if (a.basis === 'source' && lines[a.line - 1] !== a.original) changes.push('anchors.' + a.id);
      }
    }
  } else if (src.sha256) {
    report.missing.push('本次未提供原文，请显式传入 --project 或 --source 重新核对');
  }
  report.source_status = changes.length ? 'stale' : file ? 'matched' : 'unverified';
  report.source_changes = [...new Set(changes)];
  if (changes.length) {
    report.ok = false;
    report.errors.push({ code: 'SOURCE_CHANGED', field: 'source', message: '来源或定位不一致，请实读后重新拆镜，不自动更新指纹',
      refs: report.source_changes, shots: plan.shots.map(s => s.id) });
  }
}

function openEdition(directory, files) {
  const root = ordinary(directory, true);
  const metadata = files.json(path.join(root, 'revision.json'));
  const { checksum, ...revision } = metadata;
  ensure(revision.format === revisionFormat && checksum === fingerprint(revision), '版本清单不完整或已更改', 'DRAMA_REVISION');
  for (const ref of bundleFiles) {
    ensure(revision.files[ref] === digest(files.bytes(path.join(root, ref))), '交付副本已改动：' + ref, 'DRAMA_REVISION');
  }
  const plan = files.json(path.join(root, 'plan.json'));
  const report = inspectStructure(plan);
  ensure(report.ok && report.fingerprint === revision.fingerprint && equal(shotHashes(plan), revision.shots),
    '计划或镜头与上次交付不一致', 'DRAMA_REVISION');
  return { plan, revision };
}

function notesFor(version, shots, comments, input) {
  fields(input, 'reviews', ['format', 'version', 'fingerprint', 'work', 'items']);
  ensure(input.format === reviewFormat && input.work === version.work &&
    input.version === version.version && input.fingerprint === version.fingerprint,
    '意见对应其他作品或计划版本，不能直接应用', 'DRAMA_STALE_REVIEW');
  requirePlan(Array.isArray(input.items) && input.items.length, 'reviews.items', '请填写意见');
  for (const item of input.items) {
    const keys = ['shot', 'hash', 'reviewer', 'at', 'note'];
    fields(item, 'reviews.items', keys);
    for (const key of keys) string(item[key], 'reviews.items.' + key);
    ensure(Object.hasOwn(shots, item.shot) && shots[item.shot] === item.hash, '意见镜号或内容不符', 'DRAMA_STALE_REVIEW');
    ensure(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(item.at)
      && Number.isFinite(Date.parse(item.at)) && Number.isFinite(Date.parse(item.at.slice(0, 10)))
      && new Date(item.at.slice(0, 10)).toISOString().slice(0, 10) === item.at.slice(0, 10),
      '意见请填写日期 YYYY-MM-DD 或带时区的 ISO 时间');
    const record = { ...item, version: version.version };
    if (!comments.some(row => equal(row, record))) comments.push(record);
  }
}

function prepareEdition(plan, report, previous, notes, action) {
  const old = previous?.revision;
  const identity = plan.source.project_id ?? plan.workId;
  if (old) {
    const src = previous.plan.source;
    ensure((src.project_id ?? previous.plan.workId) === identity && src.unit === plan.source.unit &&
      src.scene === plan.source.scene && src.type === plan.source.type, '前版必须属于同一作品、单元和场次');
    if (['export','resume'].includes(action) && old.fingerprint === report.fingerprint) {
      if (old.impact) report.impact = old.impact;
    } else report.impact = comparePlans(previous.plan, plan);
  }
  for (const item of report.impact?.lost_speech ?? []) {
    report.review.push({ code: 'SPEECH_CHANGED', field: 'previous.shots.' + item.shot + '.cues[' + item.cue + ']',
      shot: item.shot, message: '前版 ' + item.shot + ' 的 ' + item.speaker + ' 在 [' + item.range.join(',') +
        ') 的原话未在同镜原样保留。查改词、换人、移镜或删减，核对反驳、证据和人物选择' });
  }
  if (report.impact?.packaging_changed) {
    report.review.push({ code: 'PACKAGING_CHANGED', field: 'notes',
      message: '整集包装说明有变。对照片头、片尾和相邻集，确认是试音选段还是整集交付，另查最终成片' });
  }
  const work = identity ?? old?.work ?? (action === 'export' ? randomUUID() : null);
  const version = action === 'preview' ? null : action === 'repair' ? randomUUID()
    : old?.fingerprint === report.fingerprint ? old.version : action === 'export' ? randomUUID() : null;
  const shots = shotHashes(plan);
  const comments = [...(old?.comments ?? [])];
  const current = { work, version, fingerprint: report.fingerprint };
  if (notes) {
    ensure(old && (identity || old.fingerprint === report.fingerprint), '导入意见须绑定上一完整版本和稳定作品编号');
    ensure(report.ok && !(plan.source.sha256 && report.source_status !== 'matched'), '导入意见前先核实来源');
    notesFor(current, shots, comments, notes);
  }
  report.comments = comments.map(c => ({ ...c, current: c.version === version &&
    report.ok && (!plan.source.sha256 || report.source_status === 'matched') }));
  const seen = new Set(report.comments.filter(x => x.current).map(x => x.shot));
  report.next_shot = plan.shots.find(s => !seen.has(s.id))?.id ?? null;
  report.next = !report.ok ? '先核对 errors 列出的镜头与来源，原版保持不变'
    : plan.source.sha256 && report.source_status !== 'matched' ? '请提供原文重新核对，旧意见暂作历史参考'
    : report.next_shot ? '下一份待收集意见的分镜 ' + report.next_shot : '各镜已有意见，请逐条复核，尚未采用';
  report.version = version;
  report.work = work;
  report.adopted = null;
  if (version && report.ok && (!plan.source.sha256 || report.source_status === 'matched')) {
    report.review_template = { format: reviewFormat, ...current, items: plan.shots.map(s => ({
      shot: s.id, hash: shots[s.id], reviewer: '', at: '', note: ''
    })) };
  }
  const parent = old?.version === version ? old?.parent : old?.version;
  return { format: revisionFormat, ...current, parent: parent ?? null, shots, comments };
}

function save(output, plan, report, meta, verify, api) {
  const target = path.resolve(output);
  const parent = ordinary(path.dirname(target), true);
  const name = path.basename(target);
  ensure(!target.split(path.sep).some(part => ['.writer','.git','.agents'].includes(part.toLowerCase())) &&
    !/[:\x00-\x1f]|[. ]$/.test(name), '请指定独立的制作版本目录');
  for (let dir = parent; ; dir = path.dirname(dir)) {
    ensure(!fs.existsSync(path.join(dir, 'writer.json')), '请把制作目录放在作品以外，原作不写入任何文件');
    ensure(!fs.existsSync(path.join(dir, 'revision.json')) || !fs.existsSync(path.join(dir, 'plan.json')),
      '请在原交付目录之外保存新版');
    if (dir === path.dirname(dir)) break;
  }
  ensure(!fs.existsSync(target), '已有版本不会覆盖，请换新目录', 'DRAMA_EXISTS');
  const contents = { 'plan.json': encode(plan), 'plan.md': planMarkdown(plan, report), 'review.md': reviewMarkdown(report) };
  const files = Object.fromEntries(bundleFiles.map(k => [k, digest(contents[k])]));
  const revision = { ...meta, files, checked_source: report.source_status,
    source: plan.source, usage: report.usage, impact: report.impact ?? null, next_shot: report.next_shot };
  contents['revision.json'] = encode({ ...revision, checksum: fingerprint(revision) });
  for (const value of Object.values(contents)) ensure(Buffer.byteLength(value) <= limit, '单份交付超过 8 MiB，请按场拆分');
  const prefix = '.ai-writer-drama-';
  const temp = fs.mkdtempSync(path.join(parent, prefix));
  try {
    for (const [file, value] of Object.entries(contents)) {
      fs.writeFileSync(api.safe(temp, file), value, { flag: 'wx' });
    }
    verify();
    api.promoteDirectory(temp, target);
  } catch (error) {
    api.removeStaging(temp, parent, prefix);
    throw error;
  }
  report.output = target;
}

export function dramaCommand(action, opts, api) {
  const flags = {
    source: ['source', 'project', 'unit', 'scene'],
    check: ['input', 'project', 'source', 'previous'],
    repair: ['input', 'project', 'source', 'previous', 'out'],
    export: ['input', 'project', 'source', 'previous', 'reviews', 'out'],
    resume: ['input', 'project', 'source'],
    example: []
  };
  ensure(Object.hasOwn(flags, action), 'drama 支持 example、source、check、repair、export、resume');
  for (const key of Object.keys(opts)) {
    ensure(flags[action].includes(key) && opts[key].trim(), '此操作不支持该参数或缺值：--' + key);
  }
  ensure(!(opts.project && opts.source), '--project 和 --source 只选一项');
  const files = inputs();
  if (action === 'example') {
    const file = path.join(api.root, 'examples/short-drama/pilot.json');
    return { ok: true, file, plan: files.json(file), guide: path.join(api.root, 'docs/short-drama.md') };
  }
  if (action === 'source') {
    ensure(opts.scene && opts.unit && (opts.project || opts.source), '请提供 --unit、--scene 及 --project 或 --source');
    if (opts.project) {
      const observed = registered(api, opts.project, Number(opts.unit), opts.scene);
      return { ok: !observed.changes.length, source: observed.source, changes: observed.changes };
    }
    const data = files.bytes(opts.source);
    decode(data, opts.source);
    return { ok: true, source: { type: 'text', unit: opts.unit, scene: opts.scene,
      file: path.basename(opts.source), sha256: digest(data) } };
  }
  ensure(opts.input, '缺少 --input');
  ensure(action !== 'export' || opts.out, '导出需要 --out 新版本目录');
  const prior = action === 'resume' ? opts.input : opts.previous;
  const previous = prior ? openEdition(prior, files) : null;
  let plan = action === 'resume' ? previous.plan : files.json(opts.input);
  let report = inspectStructure(plan);
  if (!report.ok) {
    const preview = retimePreview(plan, report);
    if (preview) report.retime_preview = preview;
    return report;
  }
  function audit() {
    bindSource(plan, opts, api, files, report);
    if (['export', 'repair'].includes(action) && plan.source.sha256 && report.source_status === 'unverified') {
      report.ok = false;
      report.errors.push({ code: 'SOURCE_REQUIRED', field: 'source', message: '导出或修订前请提供已绑定的 --project 或 --source' });
    }
    const sourceOK = report.ok;
    inspectDialogue(plan, report);
    return sourceOK;
  }
  const sourceOK = audit();
  if (action === 'repair') {
    const before = report;
    const repair = { input: before.fingerprint, edits: [], rechecked: false, written: false };
    if (sourceOK && !before.ok) {
      if (previous) {
        ensure(inspectDrama(previous.plan).ok && (!previous.plan.source.sha256 || previous.revision.checked_source === 'matched'),
          '前版未通过当前检查或未核实来源，不能据此自动修订。请选同场完整无误前版', 'DRAMA_REVISION');
      }
      const result = proposeRepair(plan, before.errors, previous?.plan);
      repair.edits = result.edits;
      if (result.edits.length) {
        plan = result.plan;
        report = inspectStructure(plan);
        if (report.ok) audit();
        repair.rechecked = true;
        repair.original_errors = before.errors;
        if (previous) repair.reference_version = previous.revision.version;
      }
    }
    report.repair = repair;
    if (!report.ok || !opts.out || !repair.edits.length) {
      prepareEdition(plan, report, previous, null, repair.edits.length ? 'preview' : 'check');
      delete report.review_template;
      report.next = !report.ok ? '仍有阻断，未写入。核对 errors。缺失录音需要 --previous 同场完整前版或由作者补齐'
        : repair.edits.length ? '试修重检通过。确认后加 --out 新目录写入独立修订版' : '没有可自动修订的问题，未写入';
      files.verify();
      return report;
    }
    repair.written = true;
  } else if (action !== 'check' && previous?.revision.repair && previous.revision.fingerprint === report.fingerprint) {
    report.repair = previous.revision.repair;
  }
  const meta = prepareEdition(plan, report, previous, opts.reviews && report.ok ? files.json(opts.reviews) : null, action);
  if (report.repair) meta.repair = report.repair;
  if (action === 'resume') {
    report.impact = previous.revision.impact ?? null;
    report.plan = plan;
    report.last_check = previous.revision.checked_source;
    report.parent = previous.revision.parent;
  }
  function verify() {
    if (opts.project) {
      const observed = registered(api, opts.project, plan.source.unit, plan.source.scene);
      ensure(equal(observed.source, plan.source) && !observed.changes.length, '导出期间登记来源变化', 'DRAMA_CHANGED');
    }
    files.verify();
  }
  if ((action === 'export' || action === 'repair') && report.ok) save(opts.out, plan, report, meta, verify, api);
  else files.verify();
  return report;
}
