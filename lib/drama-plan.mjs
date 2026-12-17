// A plan describes one scene. Frames, not displayed seconds, are authoritative.
import { createHash } from 'node:crypto';
import { userError } from './help.mjs';
import { inspectDialogue } from './drama-dialogue.mjs';

export const digest = data => createHash('sha256').update(data).digest('hex');
export const fingerprint = value => digest(JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
export const isHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export const sceneFields = {
  location: '时空', goal: '目标', obstacle: '阻碍', change: '变化', before: '入场', after: '出场',
  timing: '估时依据', risks: '试读风险', adaptation: '改编取舍', knowledge: '知情顺序'
};

export function requirePlan(test, field, message) {
  if (!test) throw userError(field + ' ' + message, { code: 'DRAMA_INVALID', field });
}
export function fields(v, name, keys) {
  requirePlan(v && typeof v === 'object' && !Array.isArray(v), name, '应为对象');
  for (const key of Object.keys(v)) requirePlan(keys.includes(key), name + '.' + key, '不支持该字段');
}
export function string(v, name) {
  requirePlan(typeof v === 'string' && v.trim() && !v.includes('\0'), name, '应为非空文本');
}
function list(v, field) {
  requirePlan(Array.isArray(v), field, '应为数组');
  return v;
}
function strings(v, field) {
  list(v, field).forEach((x, i) => string(x, field + '[' + i + ']'));
}
function id(v, field) {
  string(v, field);
  requirePlan(v.trim() === v && v.length <= 120 && !/[\r\n]/.test(v), field, '编号应为单行且无首尾空格');
  requirePlan(!['__proto__','prototype','constructor'].includes(v), field, '请勿使用保留字段作编号');
}
const positive = n => Number.isSafeInteger(n) && n > 0;
function relative(ref, field) {
  string(ref, field);
  requirePlan(!/[\\:\x00-\x1f]/.test(ref) && ref.split('/').every(p => p && !/[. ]$/.test(p)),
    field, '仅接受用 / 分隔的相对文件名，路径不随计划自动读取');
}

function validateHeader(plan) {
  fields(plan, 'plan', ['format', 'status', 'title', 'source', 'delivery', 'budget', 'cast', 'set',
    'shots', 'frameConvention', 'missing', 'renders', 'checks', 'scene', 'groups', 'overlays', 'anchors', 'workId', 'notes']);
  if (plan.workId !== undefined) id(plan.workId, 'workId');
  requirePlan(['short-drama-pilot/example-1', 'short-drama-plan/1'].includes(plan.format), 'format', '未知格式版本');
  string(plan.title, 'title');
  string(plan.frameConvention, 'frameConvention');
  requirePlan(plan.status === 'plan_only', 'status', '仅支持 plan_only');
  requirePlan(list(plan.renders, 'renders').length === 0, 'renders', '离线计划不含媒体');
  fields(plan.budget, 'budget', ['paid', 'limit']);
  requirePlan(plan.budget.paid === false && plan.budget.limit === null, 'budget', '仅离线计划，paid 为 false，limit 为 null');
  const checks = ['technical', 'performance', 'audience'];
  fields(plan.checks, 'checks', checks);
  for (const key of checks) requirePlan(plan.checks[key] === 'untested', 'checks.' + key, '不能把计划当作验收');
  strings(plan.missing, 'missing');
  if (plan.notes !== undefined) strings(plan.notes, 'notes');
  const media = ['width', 'height', 'fps', 'frames', 'audioHz'];
  fields(plan.delivery, 'delivery', media);
  for (const key of media) requirePlan(positive(plan.delivery[key]), 'delivery.' + key, '应为正整数');
  const src = plan.source;
  fields(src, 'source', ['type', 'unit', 'scene', 'file', 'sha256', 'project_id', 'setting_refs']);
  string(src.type, 'source.type');
  if (!positive(src.unit)) id(src.unit, 'source.unit');
  id(src.scene, 'source.scene');
  if (src.file !== null) relative(src.file, 'source.file');
  requirePlan(src.sha256 === null || (src.file && isHash(src.sha256)), 'source.sha256', '需要来源文件及 SHA-256，未知时填 null');
  if (src.project_id !== undefined) {
    id(src.project_id, 'source.project_id');
    requirePlan(positive(src.unit) && src.sha256 && ['novel','screenplay'].includes(src.type),
      'source', '登记来源需要文体、单元号与指纹');
    requirePlan(plan.workId === undefined || plan.workId === src.project_id, 'workId', '作品编号与登记来源不同');
  }
  if (plan.format === 'short-drama-plan/1') {
    requirePlan(src.project_id || plan.workId, 'workId', '未绑定已登记作品时请提供稳定作品编号');
  }
  if (src.setting_refs !== undefined) {
    requirePlan(src.project_id, 'source.setting_refs', '设定记录需要登记作品');
    const refs = src.setting_refs;
    requirePlan(refs && typeof refs === 'object' && !Array.isArray(refs), 'source.setting_refs', '应为引用到哈希的映射');
    for (const [ref, sha] of Object.entries(refs)) {
      relative(ref, 'source.setting_refs');
      requirePlan(isHash(sha), 'source.setting_refs.' + ref, '应为 SHA-256');
    }
  }
  if (plan.scene !== undefined) {
    fields(plan.scene, 'scene', Object.keys(sceneFields));
    for (const [k, v] of Object.entries(plan.scene)) string(v, 'scene.' + k);
  }
}

// Declaration order is presentation order, not a dependency graph or story chronology.
export function inspectDrama(plan) {
  const report = inspectStructure(plan);
  return report.ok ? inspectDialogue(plan, report) : report;
}

// Earlier editions must still be readable, then audited with today's rules.
export function inspectStructure(plan) {
  validateHeader(plan);
  const { shots, delivery, cast } = plan;
  const errors = [], review = [], missing = [...plan.missing];
  const usage = [], groups = [], timeline = [], voices = [];
  const issue = (code, field, message, extra) => errors.push({ code, field, message, ...extra });
  const ask = (field, message, extra) => review.push({ field, message, ...extra });
  if (!plan.source.sha256) missing.push('原文指纹未提供，来源未核实');
  const needed = ['goal', 'change', 'timing', 'risks'].filter(key => !plan.scene?.[key]);
  if (needed.length) missing.push('场次待核　' + needed.map(k => sceneFields[k]).join('、'));
  function unique(rows, field, key = 'id') {
    const ids = new Set();
    for (const [i, row] of list(rows, field).entries()) {
      const name = field + '[' + i + '].' + key;
      id(row?.[key], name);
      requirePlan(!ids.has(row[key]), name, '重复编号 ' + row[key]);
      ids.add(row[key]);
    }
    return ids;
  }
  const characters = unique(cast, 'cast');
  const looks = unique(cast, 'cast', 'look');
  const shotIds = unique(shots, 'shots');
  requirePlan(shots.length, 'shots', '至少需要一镜');
  const byId = new Map(shots.map((s, i) => [s.id, i]));
  for (const c of cast) {
    const key = 'cast.' + c.id;
    fields(c, key, ['id', 'name', 'look', 'face', 'costume', 'voice', 'references', 'status']);
    if (c.name !== undefined) string(c.name, key + '.name');
    for (const prop of ['face', 'costume', 'voice']) string(c[prop], key + '.' + prop);
    strings(c.references, key + '.references');
    if (!c.references.length) ask(key + '.references', '人物参考待补，沿用文字草案');
    requirePlan(c.status === 'draft', key + '.status', '人物卡只能是草案');
  }
  fields(plan.set, 'set', ['id', 'blocking', 'props', 'references']);
  id(plan.set.id, 'set.id');
  string(plan.set.blocking, 'set.blocking');
  strings(plan.set.props, 'set.props');
  strings(plan.set.references, 'set.references');
  if (!plan.set.references.length) ask('set.references', '场景参考待补，沿用调度说明');
  const props = new Set(plan.set.props);
  requirePlan(props.size === plan.set.props.length, 'set.props', '请区分同名道具');
  function span(range, field, context) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger)
      || range[0] < 0 || range[0] >= range[1] || range[1] > delivery.frames) {
      issue('RANGE', field, '帧必须为整数且 0 ≤ 起点 < 终点 ≤ 总帧数', context);
      return false;
    }
    return true;
  }
  function join(left, right, previous, next) {
    if (left === right) return;
    const range = [Math.min(left, right), Math.max(left, right)];
    const gap = left < right;
    issue(gap ? 'GAP' : 'OVERLAP', 'shots.range',
      (gap ? '主画面缺口' : '主画面重叠') + ' ' + (range[1] - range[0]) + ' 帧 [' + range.join(',') + ')',
      { previous, next, range });
  }
  const edges = new Map(shots.map(s => [s.id, []]));
  for (const [i, s] of shots.entries()) {
    const key = 'shots.' + s.id;
    const ctx = { shot: s.id };
    const previous = shots[i - 1];
    fields(s, key, ['id', 'range', 'looks', 'first', 'motion', 'cues', 'sound', 'in', 'out', 'cut',
      'props', 'dependsOn', 'notes', 'visible', 'mentions', 'states', 'performance', 'continuous', 'transition']);
    if (s.continuous !== undefined) requirePlan(typeof s.continuous === 'boolean', key + '.continuous', '需要布尔值');
    if (s.transition !== undefined) {
      string(s.transition, key + '.transition');
      ask(key + '.transition', '特殊转场只作文字说明，须另核混合时点和声画关系，主画面仍须连续', ctx);
    }
    for (const prop of ['first', 'motion', 'sound', 'in', 'out', 'cut']) string(s[prop], key + '.' + prop);
    if (s.performance !== undefined) string(s.performance, key + '.performance');
    const valid = span(s.range, key + '.range', ctx);
    if (valid) {
      if (!previous) join(0, s.range[0], null, s.id);
      else if (timeline[i - 1].valid) join(previous.range[1], s.range[0], previous.id, s.id);
      if (i === shots.length - 1) join(s.range[1], delivery.frames, s.id, null);
    }
    const row = { id: s.id, valid, range: s.range, cues: [] };
    timeline.push(row);
    strings(s.looks, key + '.looks');
    if (s.notes !== undefined) strings(s.notes, key + '.notes');
    for (const [prop, known] of [['looks', looks], ['visible', characters], ['mentions', characters], ['props', props], ['dependsOn', shotIds]]) {
      if (s[prop] === undefined) continue;
      const refs = s[prop];
      strings(refs, key + '.' + prop);
      requirePlan(new Set(refs).size === refs.length, key + '.' + prop, '重复引用');
      for (const ref of refs) {
        if (!known.has(ref)) issue('UNKNOWN_REF', key + '.' + prop, '未知引用 ' + ref, ctx);
        else if (prop === 'dependsOn') edges.get(ref).push(s.id);
        else usage.push({ shot: s.id, kind: prop, ref });
      }
    }
    if (s.visible === undefined && s.looks.length) ask(key + '.looks', '造型用途未说明，不据此认定人物出镜', ctx);
    if (s.continuous === false) ask(key + '.continuous', '按声明的非连续切换复核各自时空内的状态', ctx);
    if (previous && previous.out !== s.in) {
      ask(key + '.in', '并排核对相邻状态，措辞不同或转场不一定矛盾', {
        ...ctx, previous: previous.id, before: previous.out, after: s.in
      });
    }
    if (s.states !== undefined) {
      fields(s.states, key + '.states', ['in', 'out']);
      for (const side of ['in', 'out']) {
        const states = s.states[side];
        fields(states, key + '.states.' + side, plan.set.props);
        for (const [prop, value] of Object.entries(states)) {
          string(value, key + '.states.' + side + '.' + prop);
          if (!s.props?.includes(prop)) issue('UNBOUND_PROP', key + '.props', '状态对应的道具未引用 ' + prop, ctx);
          const last = previous?.states?.out;
          if (s.continuous !== false && side === 'in' && last && Object.hasOwn(last, prop) && last[prop] !== value) {
            issue('PROP_STATE', key + '.states.in.' + prop, '连续镜头同一道具状态码不一致',
              { ...ctx, previous: previous.id, before: last[prop], after: value });
          }
        }
      }
    }
    for (const [j, c] of list(s.cues, key + '.cues').entries()) {
      const f = key + '.cues[' + j + ']';
      fields(c, f, ['speaker', 'mode', 'range', 'text', 'bridge', 'overlap', 'direction']);
      string(c.speaker, f + '.speaker');
      string(c.text, f + '.text');
      if (c.direction !== undefined) string(c.direction, f + '.direction');
      requirePlan(['onscreen', 'offscreen', 'voiceover'].includes(c.mode), f + '.mode', '需要 onscreen、offscreen 或 voiceover');
      for (const flag of ['bridge', 'overlap']) {
        if (c[flag] !== undefined) requirePlan(typeof c[flag] === 'boolean', f + '.' + flag, '需要布尔值');
      }
      if (!characters.has(c.speaker)) issue('UNKNOWN_SPEAKER', f + '.speaker', '未知说话人 ' + c.speaker, ctx);
      usage.push({ shot: s.id, kind: 'voice', ref: c.speaker, cue: j });
      if (c.mode === 'onscreen') {
        const question = s.visible && !s.visible.includes(c.speaker)
          ? '画内开口者 ' + c.speaker + ' 未列入可见人物，核对构图或声源标注'
          : '核对画内开口者 ' + c.speaker + ' 与可见动作、听者反应';
        ask(f, question, ctx);
      }
      if (c.bridge || c.overlap) ask(f, '核对跨镜或叠声的入点、尾字与听者依据', ctx);
      if (span(c.range, f + '.range', ctx) && valid) {
        const [start, end] = c.range, [a, b] = s.range;
        if (end <= a || start >= b || (!c.bridge && (start < a || end > b))) {
          issue('CUE_RANGE', f + '.range', '对白必须与所属镜相交，跨镜需显式声明 bridge', ctx);
        }
        row.cues.push({ index: j, range: c.range, local: [start - a, end - a] });
        voices.push({ start, end, overlap: c.overlap, field: f, shot: s.id });
      }
    }
  }

  // Silence here means no planned dialogue, not a claim about acting or ambient sound.
  // Keep the author's cue order intact. Merge spans separately, including bridges.
  if (errors.length === 0) {
    voices.sort((a, b) => a.start - b.start);
    const spans = [];
    let longest;
    for (const v of voices) {
      const last = spans.at(-1);
      if (!last || last[1] <= v.start) spans.push([v.start, v.end]);
      else {
        if (!v.overlap && !longest.overlap) {
          ask(v.field, '与 ' + longest.field + ' 同时发声，请核对是否有意抢话', { shot: v.shot });
        }
        last[1] = Math.max(last[1], v.end);
      }
      if (!longest || longest.end < v.end) longest = v;
    }
    let i = 0;
    for (const row of timeline) {
      let [cursor, end] = row.range;
      row.without_dialogue = [];
      while (i < spans.length && spans[i][0] < end) {
        const [a,b] = spans[i];
        if (a > cursor) row.without_dialogue.push([cursor, a]);
        cursor = Math.max(cursor, b);
        if (b > end) break;
        i++;
      }
      if (cursor < end) row.without_dialogue.push([cursor, end]);
    }
  }

  // Only explicitly declared upstream references participate in cycle checks.
  const degree = new Map(shots.map(s => [s.id, 0]));
  for (const children of edges.values()) for (const child of children) degree.set(child, degree.get(child) + 1);
  const queue = [...shotIds].filter(k => degree.get(k) === 0);
  for (const current of queue) for (const child of edges.get(current)) {
    const n = degree.get(child) - 1;
    degree.set(child, n);
    if (!n) queue.push(child);
  }
  if (queue.length < shots.length) {
    const blocked = [...shotIds].filter(k => degree.get(k) > 0);
    issue('CYCLE', 'shots.dependsOn', '循环依赖及受其阻断的镜头：' + blocked.join('、'), { blocked });
  }

  for (const name of ['overlays', 'groups', 'anchors']) {
    if (plan[name] !== undefined) unique(plan[name], name);
  }
  for (const layer of plan.overlays ?? []) {
    const f = 'overlays.' + layer.id;
    fields(layer, f, ['id', 'range', 'text']);
    span(layer.range, f + '.range', {});
    string(layer.text, f + '.text');
    ask(f, '叠层独立于主画面，核对是否提前透露信息');
  }
  for (const group of plan.groups ?? []) {
    const f = 'groups.' + group.id;
    fields(group, f, ['id', 'shots']);
    strings(group.shots, f + '.shots');
    const start = byId.get(group.shots[0]);
    if (start === undefined || !group.shots.every((v, i) => byId.get(v) === start + i)) {
      issue('GROUP', f, '连读组须按主线连续列出有效镜号');
    } else if (group.shots.every(k => timeline[byId.get(k)].valid)) {
      const offset = shots[start].range[0];
      groups.push({ id: group.id, offset, shots: group.shots.map((k,i) => ({
        id: k, local: shots[start + i].range.map(v => v - offset)
      })) });
    }
  }

  for (const a of plan.anchors ?? []) {
    const f = 'anchors.' + a.id;
    fields(a, f, ['id', 'basis', 'line', 'original', 'shot', 'field', 'quote', 'cue', 'speaker']);
    requirePlan(['source','suggestion','pending'].includes(a.basis), f + '.basis', '需要 source、suggestion 或 pending');
    if (a.basis === 'source') {
      requirePlan(positive(a.line), f + '.line', '需要原文行号');
      string(a.original, f + '.original');
    } else {
      requirePlan(a.line === undefined && a.original === undefined, f, '建议不能冒充原文');
      ask(f, '新增内容待作者确认，不登记为原文或剧情事实', { shot: a.shot });
    }
    requirePlan(['first', 'motion', 'cut', 'sound', 'cue'].includes(a.field), f + '.field', '未知镜头定位字段');
    string(a.quote, f + '.quote');
    id(a.shot, f + '.shot');
    const s = shots[byId.get(a.shot)];
    if (!s) {
      issue('UNKNOWN_SHOT', f + '.shot', '引用镜头不存在 ' + a.shot);
      continue;
    }
    let covered;
    if (a.field === 'cue') {
      requirePlan(Number.isSafeInteger(a.cue) && a.cue >= 0, f + '.cue', '需要从 0 开始的对白序号');
      id(a.speaker, f + '.speaker');
      const line = s.cues[a.cue];
      covered = line?.speaker === a.speaker && line?.text === a.quote;
    } else {
      requirePlan(a.cue === undefined && a.speaker === undefined, f, '只有 cue 能绑定说话人');
      covered = s[a.field].includes(a.quote);
    }
    if (!covered) ask(f, '原绑定未覆盖，复核原句、说话人或动作，不按同文自动重绑', { shot: a.shot, quote: a.quote, ...(a.original ? { original: a.original, line: a.line } : {}) });
  }
  if (!plan.anchors?.length) ask('source', '未标逐项依据。按原文复核首个动作、听者反应、知情顺序与删并代价');
  return { ok: !errors.length, status: 'plan_only', fingerprint: fingerprint(plan),
    errors, review, missing, usage, groups, timeline, seconds: delivery.frames / delivery.fps };
}
