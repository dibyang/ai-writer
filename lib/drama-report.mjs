import { isDeepStrictEqual as equal } from 'node:util';
import { fingerprint, sceneFields } from './drama-plan.mjs';

const index = list => new Map(list.map(x => [x.id, x]));

// Bind a review to the planned shot and its direct inputs, never its list position.
export function shotHashes(plan) {
  const cast = index(plan.cast);
  const looks = new Map(plan.cast.map(({ voice, ...look }) => [look.look, look]));
  const anchors = new Map(plan.shots.map(s => [s.id, []]));
  for (const item of plan.anchors ?? []) anchors.get(item.shot).push(item);
  const { frames, ...format } = plan.delivery;
  return Object.fromEntries(plan.shots.map(s => [s.id, fingerprint({
    shot: s, format, blocking: plan.set.blocking, set: plan.set.id,
    references: plan.set.references,
    looks: s.looks.map(k => looks.get(k)), voices: s.cues.map(c => cast.get(c.speaker).voice),
    anchors: anchors.get(s.id)
  })]));
}

export function comparePlans(old, plan) {
  const before = index(old.shots), after = index(plan.shots);
  const cast = index(plan.cast), oldCast = index(old.cast);
  const prior = shotHashes(old), next = shotHashes(plan);
  const changed = new Set(), removed = [], boundaries = [], shifts = [], cues = [];
  const downstream = new Map(plan.shots.map(s => [s.id, []]));
  for (const s of old.shots) if (!after.has(s.id)) removed.push(s.id);
  const oldEdges = new Map(old.shots.slice(1).map((s, i) => [s.id, old.shots[i].id]));
  for (const s of plan.shots) {
    for (const upstream of s.dependsOn ?? []) downstream.get(upstream).push(s.id);
    const prev = before.get(s.id);
    if (prev && prior[s.id] === next[s.id]) continue;
    changed.add(s.id);
    if ((!prev && s.cues.length) || (prev && !equal(prev.cues, s.cues)) || s.cues.some(c => cast.get(c.speaker).voice !== oldCast.get(c.speaker)?.voice)) cues.push(s.id);
  }
  // A one-shot replacement prompts adjacent continuity review, not a full rewrite.
  for (const [i, s] of plan.shots.entries()) {
    const previous = plan.shots[i - 1];
    if (previous && (changed.has(previous.id) || changed.has(s.id) || oldEdges.get(s.id) !== previous.id)) {
      boundaries.push([previous.id, s.id]);
    }
    const was = before.get(s.id);
    if (!was) continue;
    const offset = s.range[0] - was.range[0];
    if (offset) shifts.push({ shot: s.id, frames: offset,
      suggested_cues: was.cues.map(c => c.range.map(n => n + offset)) });
  }
  const affected = new Set(changed);
  for (const id of affected) for (const child of downstream.get(id)) affected.add(child);
  const lost_speech = [];
  for (const s of old.shots) {
    const retained = new Map();
    const key = c => JSON.stringify([c.speaker, c.text]);
    for (const c of after.get(s.id)?.cues ?? []) retained.set(key(c), (retained.get(key(c)) ?? 0) + 1);
    for (const [cue,c] of s.cues.entries()) {
      const count = retained.get(key(c)) ?? 0;
      if (count) retained.set(key(c), count - 1);
      else lost_speech.push({ shot: s.id, cue, speaker: c.speaker, range: c.range });
    }
  }
  const packaging = p => (p.notes ?? []).filter(n => /片头|片尾|集名|预告|署名|主题曲/.test(n));
  return {
    changed: [...changed], removed, boundaries, shifts, cues,
    lost_speech, packaging_changed: !equal(packaging(plan), packaging(old)),
    dependents: [...affected].filter(k => !changed.has(k)),
    duration_delta: plan.delivery.frames - old.delivery.frames,
    source_changed: !equal(plan.source, old.source),
    source_review: !equal(plan.source, old.source) ? plan.shots.map(s => s.id) : [],
    scene_changed: !equal(plan.scene, old.scene),
    notes_changed: !equal(plan.notes, old.notes),
    overlays_changed: !equal(plan.overlays, old.overlays),
    groups_changed: !equal(plan.groups, old.groups),
    order_changed: !equal([...before.keys()], [...after.keys()]),
    note: '仅列出待核范围。位移按新旧镜头起点计算，不移动原文、对白或素材。'
  };
}

// A duration edit may leave an otherwise valid draft with gaps or overlaps.
// Give a preview in current presentation order, without modifying global frames.
export function retimePreview(plan, report) {
  if (!report.errors.length || report.errors.some(e => !['GAP','OVERLAP','CUE_RANGE'].includes(e.code))) return;
  let start = 0;
  const shifts = [];
  for (const s of plan.shots) {
    const end = start + (s.range[1] - s.range[0]);
    if (!Number.isSafeInteger(end)) return;
    const frames = start - s.range[0];
    if (frames) {
      const suggested_cues = s.cues.map(c => c.range.map(n => n + frames));
      if (!suggested_cues.flat().every(Number.isSafeInteger)) return;
      shifts.push({ shot: s.id, frames, range: [start,end], suggested_cues });
    }
    start = end;
  }
  if (shifts.length || start !== plan.delivery.frames) {
    return { frames: start, shifts, note: '仅按现有镜序和各镜长度估算。手动核对总帧、跨镜声、字幕及台词，不自动移动。' };
  }
}

// Keep author-provided text literal in the generated documents.
function md(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_{}[\]()#!|~]/g, '\\$&').replace(/\r?\n/g, '<br>');
}
const interval = r => '[' + r.join(', ') + ')';
const names = xs => xs.length ? xs.map(md).join('、') : '无';
const lines = xs => xs.join('\n') + '\n';
const modes = { onscreen: '画内', offscreen: '画外', voiceover: '旁白' };
const kinds = { looks: '造型引用', mentions: '仅提及', visible: '可见', voice: '发声', props: '道具' };
const bases = { source: '原文', pending: '待确认', suggestion: '表演建议' };

export function planMarkdown(plan, report) {
  const { source, delivery: d } = plan;
  const out = ['# ' + md(plan.title) + ' · 离线分镜草案', '',
    '未拍摄、未试音、未采用。时长为排演前估计，帧区间含起点、不含终点。', '',
    [d.width + ' × ' + d.height, d.fps + ' fps', d.frames + ' 帧', +report.seconds.toFixed(4) + ' 秒', d.audioHz + ' Hz'].join(' · '), '',
    '## 场次与来源', '',
    md(source.unit) + ' / ' + md(source.scene) + ' · ' + md(source.file ?? '无文件') + ' · ' + md(source.sha256 ?? '无来源指纹'), '',
    '本次来源　' + (report.source_status === 'matched' ? '指纹已核，语义待核' : '未核实'), '',
    '计划指纹 ' + report.fingerprint, ''];
  for (const [key, label] of Object.entries(sceneFields)) {
    if (plan.scene?.[key]) out.push('- **' + label + '**　' + md(plan.scene[key]));
  }
  for (const note of plan.notes ?? []) out.push('- 全场备注（不表演）　' + md(note));
  out.push('', '## 人物与空间', '', md(plan.set.id) + '　' + md(plan.set.blocking),
    '', '道具　' + names(plan.set.props), '', '场景参考　' + names(plan.set.references), '');
  for (const c of plan.cast) {
    out.push('### ' + md(c.name ?? c.id) + ' · ' + md(c.id) + ' / ' + md(c.look), '',
      md(c.face) + '。' + md(c.costume) + '。声音草案　' + md(c.voice), '',
      '参考　' + names(c.references), '');
  }
  out.push('## 分镜', '');
  for (const [i, s] of plan.shots.entries()) {
    const duration = s.range[1] - s.range[0];
    out.push('### ' + (i + 1) + ' · ' + md(s.id) + '　' + interval(s.range)
      + '　' + duration + ' 帧，约 ' + +(duration / d.fps).toFixed(4) + ' 秒', '',
      '- 首帧　' + md(s.first), '- 动作　' + md(s.motion), '- 现场声　' + md(s.sound));
    if (s.performance) out.push('- 表演　' + md(s.performance));
    if (s.continuous === false) out.push('- 非连续切换，分开核对时空关系');
    if (s.transition) out.push('- 转场建议（待核）　' + md(s.transition));
    if (!s.cues.length) out.push('- 无对白');
    for (const [j, c] of s.cues.entries()) {
      out.push('- ' + md(c.speaker) + '（' + modes[c.mode] + (c.bridge ? '、跨镜' : '') + (c.overlap ? '、叠声' : '') +
        '）' + interval(c.range) + '，镜内 ' + interval(report.timeline[i].cues[j].local) + '　' + md(c.text)
        + (c.direction ? '　' + md(c.direction) : ''));
    }
    out.push('- 造型　' + names(s.looks) + '　可见人物　' + (s.visible ? names(s.visible) : '未标明'),
      '- 无对白窗口（仍可有动作和环境声）　' + names(report.timeline[i].without_dialogue.map(r => interval(r) + ' ' + (r[1] - r[0]) + ' 帧')),
      '- 仅提及　' + names(s.mentions ?? []) + '　上游　' + names(s.dependsOn ?? []),
      '- 道具　' + (s.props ? names(s.props) : '未标明'),
      '- 入镜　' + md(s.in), '- 出镜　' + md(s.out), '- 切出　' + md(s.cut));
    if (s.states) out.push('- 道具状态　' + md(JSON.stringify(s.states)));
    for (const note of s.notes ?? []) out.push('- 备注（不表演）　' + md(note));
    out.push('');
  }
  if (plan.anchors?.length) out.push('## 原场与分镜对照', '');
  for (const a of plan.anchors ?? []) {
    out.push('- ' + bases[a.basis] + ' ' + md(a.id) + '　' + (a.line ? '第 ' + a.line + ' 行「' + md(a.original) + '」 → ' : '')
      + md(a.shot) + ' / ' + a.field + (a.speaker ? ' ' + md(a.speaker) + ' 第 ' + (a.cue + 1) + ' 句' : '') + '　' + md(a.quote));
  }
  for (const layer of plan.overlays ?? []) out.push('- 叠层 ' + md(layer.id) + ' ' + interval(layer.range) + '　' + md(layer.text));
  for (const group of report.groups) {
    out.push('- 连读 ' + md(group.id) + '　起点 ' + group.offset + '　' + group.shots.map(x => md(x.id) + interval(x.local)).join('、'));
  }
  out.push('', '## 待补资料', '', ...report.missing.map(x => '- ' + md(x)));
  return lines(out);
}

export function reviewMarkdown(report) {
  const out = ['# 离线复核页', '', '结构检查完成不代表排演、观众验证或作者采用。', '',
    '版本 ' + md(report.version) + ' · 来源' + (report.source_status === 'matched' ? '指纹已核' : '未核实'), '',
    '计划 ' + report.fingerprint, '', '下次　' + md(report.next), '', '## 逐项核对', '',
    '- 按作者指定的呈现顺序核对原话与动作，保留倒叙、抢话和交切。核对首次透露、听者反应与新增动作依据。',
    '- 试读对白，留意无声动作、声画跨切和字幕。逐镜核对道具、视线和连续性。',
    '- 有追问先找铺垫。要求重播后，核对第二次播放、明确拒绝或有意悬停的依据。',
    '- 交接整集时，对照前版核冲突、选择和约定的片头片尾。修后按最终版本整集复审，检查相邻集。详见 drama example 返回的 guide。'];
  for (const x of report.review) {
    out.push('- ' + md(x.field) + '　' + md(x.message) + (x.quote ? '　' + md(x.quote) : ''));
    if (x.original) out.push('  - 第 ' + x.line + ' 行「' + md(x.original) + '」');
    if (x.previous) out.push('  - ' + md(x.previous) + '　' + md(x.before) + ' → ' + md(x.shot) + '　' + md(x.after));
  }
  if (report.dialogue?.length) {
    out.push('', '## 计划中的对白依据', '', '按发声窗标注。仅供回查计划，尚未听到实际声音。');
    for (const item of report.dialogue) {
      const windows = [item.evidence_range, item.request_range, item.range].filter(Boolean);
      out.push('- ' + md(item.message) + '　' + windows.map(interval).join(' → '));
    }
  }
  if (report.repair) {
    out.push('', '## 离线修订记录', '', '待修稿指纹 ' + md(report.repair.input), '',
      '以下变更仅经文字重检。请对最终版本重新整集复审，未做媒体实测或作者采用。');
    for (const edit of report.repair.edits) {
      out.push('- ' + md(edit.field) + '　' + md(edit.reason) + '，依据镜号 ' + names(edit.evidence),
        '  - ' + md(JSON.stringify(edit.from)) + ' → ' + md(JSON.stringify(edit.to)));
    }
  }
  out.push('', '## 影响范围', '');
  for (const x of report.usage) out.push('- ' + kinds[x.kind] + '　' + md(x.ref) + ' → ' + md(x.shot));
  if (report.impact) {
    const x = report.impact;
    out.push('', '变更　' + names(x.changed) + '　移除　' + names(x.removed) + '　下游　' + names(x.dependents),
      '', '配音、字幕与反应时点　' + names(x.cues), '', '衔接　' + names(x.boundaries.map(p => p.join(' → '))));
    if (x.source_changed) out.push('- 来源变化，需核对　' + names(x.source_review));
    if (x.scene_changed || x.overlays_changed || x.groups_changed) out.push('- 场次、叠层或连读组有变，请核对披露时点和调度');
    if (x.notes_changed) out.push('- 全场备注有变，核对哪些说明影响了动作或信息披露');
    out.push('- 总帧数变化　' + x.duration_delta + ' 帧');
    for (const s of x.shifts) out.push('- ' + md(s.shot) + '　起点位移 ' + s.frames + ' 帧，复核对白 ' + names(s.suggested_cues.map(interval)));
  }
  out.push('', '## 人工意见', '', '仅记录有版本依据的意见。历史意见不确认新版。请在独立意见文件中填写，勿编辑交付副本。', '');
  for (const x of report.comments) {
    out.push('- ' + (x.current ? '本版' : '历史') + ' · ' + md(x.shot) + ' · ' + md(x.version) + '　' + md(x.reviewer) + '　' + md(x.at) + '　' + md(x.note));
  }
  out.push('', '## 待补资料', '', ...report.missing.map(x => '- ' + md(x)));
  return lines(out);
}
