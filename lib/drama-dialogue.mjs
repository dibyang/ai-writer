import { isDeepStrictEqual as equal } from 'node:util';

// This pass reads declared cues, never infers a sound from an action or a note.
// Keep the grammar small. Ambiguous references go to a reader, never an editor.
const quantity = /(?<![0-9０-９零〇一二两三四五六七八九十百千万亿])([0-9０-９零〇一二两三四五六七八九十百千万亿]{1,12})\s*(个人|小时|分钟|公斤|公里|张|章|个|人|位|份|件|箱|本|元|圆|块|瓶|封|次|遍|辆|枚|把|包|袋|只|支|枝|票|条|斤|米|天|年|岁|页|套|桌|名|场|杯|笔|台|秒|点|号|班|盘|间|串|床|颗|棵|趟|组|批|盒)/gu;
const quote = /^(?:(?:[你您](?:们|在录音里)?|录音[里中]?)(?:不是)?(?:才刚|刚刚|刚才|方才|刚|前面|先前|之前|明明)|(?:刚才|刚刚|方才|先前)[你您])(?:明明)?(?:说|报|提)(?:过|了)?(?:的是|的|是)?[：:“「『，, \t]*$/u;
const intent = /试探|诈[他她问一]|激将|套[话出]|诱[导使他她]|故意|有意|刻意|说谎|撒谎|骗|谎称|假装|装[作傻糊]|故作|反讽|设[套局]|明知|谎话|误引|留白|悬停|下集揭/;
const perception = /不可靠|抢话|插话|交叉剪辑|交切|倒叙|闪回|[记听说报]错|错[听记报]|误[听记报]|口误|误会|没听|没有听|听不|不确定|记忆偏差|旁白|心声|独白|只有观众|仅观众|耳机里/;
const vague = /大约|大概|可能|好像|似乎|左右|差不多|不到|至少|以上|以下|约|几|多|来[个张]|上下|至|或|还是|[~～—\-+./%％]|[0-9０-９零〇一二两三四五六七八九十百][点到、][0-9０-９零〇一二两三四五六七八九十百]/;
const recording = /录音|录下|录制|语音|音频|录[像影]|外放|留言|磁带|录声|录播|答录机/;
const request = /(?:再来[一1１][次遍](?:录音|语音|留言)|再(?:给我|给[他她]们?|把(?:这|那)?(?:段)?(?:录音|语音|留言|音频))?(?:播放?|放|听)(?:给我听)?[一1１][次遍]|(?:重播|回放|重放|重新(?:播放?|放))(?:[一1１][次遍])?)/;
const refusal = /拒[绝播]|没电|断电|关机|死机|失灵|电[池量]耗尽|电话打断|故障|损坏|坏了|卡住|已删|掐断|按停|不予回应|没有答应|(?:放|播)不[出成了]|(?:无法|未能|没能|不肯|不能|不愿|不再).{0,5}[播放]|(?:播放|重播|回放|重放).{0,5}(?:失败|中断|不了)|(?:留到|等到|延至)?下[一回]?[集场](?:才|再|播放|重播|$|\s)/;

function number(digits) {
  const s = digits.normalize('NFKC').replaceAll('两', '二').replaceAll('〇', '零');
  if (/^(?:0|[1-9]\d{0,8})$/.test(s)) return Number(s);
  // Restrict the rule to unambiguous digits or conventional tens.
  if (!/^(?:[一二三四五六七八九]?十[一二三四五六七八九]?|[零一二三四五六七八九])$/.test(s)) return null;
  const n = c => '零一二三四五六七八九'.indexOf(c);
  if (!s.includes('十')) return n(s);
  const [a,b] = s.split('十');
  return 10 * (a ? n(a) : 1) + (b ? n(b) : 0);
}

const compact = text => text.normalize('NFKC').replace(/[\s，。！？、“”‘’：；,.!?:;「」『』]/gu, '');
const cueField = e => 'shots.' + e.shot.id + '.cues[' + e.j + '].text';
const description = s => [s.motion, s.sound, s.cut, s.transition, s.performance, ...(s.notes ?? [])].join(' ');
const uncertain = e => e.c.bridge || e.c.overlap || intent.test(e.context) || perception.test(e.context);
const playback = e => e.c.mode !== 'onscreen' && recording.test(e.shot.sound + ' ' + (e.c.direction ?? ''));
const amounts = text => [...text.matchAll(quantity)];

function inspectQuote(e, basis, report) {
  const text = e.c.text.trimStart();
  const terms = amounts(text);
  const term = terms[0];
  if (!term || !quote.test(text.slice(0, term.index))) return;
  const field = cueField(e);
  const info = { shot: e.shot.id, cue: e.j, field, actual: term[0], evidence_shot: basis?.shot.id };
  function ask(why) {
    report.review.push({ ...info, code: 'QUOTE_REVIEW', message: e.shot.id + ' 追问「' + term[0] + '」' + why + '，请核对听者依据，保留作者意图' });
  }
  if (!basis || basis.c.speaker === e.c.speaker || basis.c.range[1] > e.c.range[0]) return ask('缺少紧邻且已说完的对方原话');
  const facts = amounts(basis.c.text);
  if (!facts.length) return ask('在 ' + basis.shot.id + ' 的紧邻原话中找不到数量铺垫');
  if (e.notes.quote || uncertain(e) || uncertain(basis) || vague.test(text + basis.c.text) ||
      terms.length !== 1 || facts.length !== 1 || /(?:吗|(?<!什)么|吧|对不对|是不是|确定)[？?。！!，, ]*$/.test(text) ||
      /^[？?]/.test(text.slice(term.index + term[0].length))) return ask('可能有意、含混或缺少唯一的前文数量');
  const fact = facts[0];
  if (fact[2] !== term[2]) return ask('与 ' + basis.shot.id + ' 量词不同，不能按读音或相同数字替换');
  const a = number(term[1]), b = number(fact[1]);
  if (a === null || b === null) return ask('数值读法需确认');
  const tail = (line, match) => line.slice(match.index + match[0].length).split(/[，,。！？!?：:、…\s”」』]/u, 1)[0];
  const noun = tail(text, term);
  if (noun && (noun !== tail(basis.c.text, fact) || !/^[\p{Script=Han}]{1,5}$/u.test(noun))) return ask('指代的对象需确认');
  if (a === b) {
    report.dialogue.push({ ...info, code: 'QUOTE_MATCH', evidence_cue: basis.j,
      evidence_range: basis.c.range, range: e.c.range,
      message: basis.shot.id + '「' + fact[0] + '」与 ' + e.shot.id + ' 的追问数量一致' });
    return;
  }
  const offset = e.c.text.length - text.length + term.index;
  report.errors.push({ ...info, code: 'QUOTE_QUANTITY_MISMATCH', evidence_cue: basis.j,
    expected: fact[0], offset, from: term[1], to: fact[1],
    message: e.shot.id + ' 追问引用「' + term[0] + '」，但紧邻的 ' + basis.shot.id + ' 原话是「' + fact[0] + '」。核对原句或注明试探、误引等表演依据' });
}

const alternate = /篡改|剪辑|剪切版|拼接|断章取义|截取|剪取|选段|节选|片段|只[放播听]|只重播|局部回放|掐头去尾|剪[掉短去]|[动做](?:过|了)?手脚|伪造|造假|捏造|二次加工|改了录音|伪录|另[一段条个]|不同录音|多段|变造|调包|改录|换了录音|不是同一|非同一|[被遭](?:人|他|她)?(?:修改|改|替换)|只保留|只截|改口供/;
const label = /(?:录音|语音|音频|留言|磁带|录[像影])(?:编号)?\s*[#：:「“【]?\s*([A-Za-z0-9][A-Za-z0-9_.-]*|[甲乙丙丁])(?=$|[\s，。、；,;:：」”】]|第|重|回|再|首|初)/u;
const recordId = e => label.exec(e.shot.sound)?.[1] ?? label.exec(e.c.direction ?? '')?.[1];
const sameTrack = /同一(?:段|条|份|个)?(?:录音|语音|音频|留言|磁带|录[像影])|原录音|原声重播/;
const termsAsNumbers = text => compact(text.replace(quantity, (all, n, unit) => (number(n) ?? n) + unit));

function checkRecordings(events, report) {
  const byLabel = new Map(), byShot = new Map();
  let last;
  for (const e of events) {
    if (playback(e)) byShot.set(e.i, (byShot.get(e.i) ?? 0) + 1);
  }
  for (const e of events) {
    if (!playback(e)) continue;
    const id = recordId(e);
    const same = sameTrack.test(e.shot.sound + ' ' + (e.c.direction ?? ''));
    const baseline = id && byLabel.has(id) ? byLabel.get(id) : same ? last : null;
    last = e;
    if (id && !byLabel.has(id)) byLabel.set(id, e);
    if (!baseline || baseline.i === e.i || compact(baseline.c.text) === compact(e.c.text)) continue;
    const firstId = recordId(baseline);
    const detail = { shot: e.shot.id, field: cueField(e), cue: e.j,
      evidence_shot: baseline.shot.id, evidence_cue: baseline.j };
    if (e.notes.replay || (!same && !/重播|重放|回放|再[次度]播放|第二次|第2次/.test(e.context)) ||
        (id && firstId && id !== firstId) || uncertain(e) || uncertain(baseline) ||
        alternate.test(e.context + ' ' + baseline.context) || byShot.get(e.i) !== 1 || byShot.get(baseline.i) !== 1 ||
        e.c.speaker !== baseline.c.speaker || e.c.range[0] < baseline.c.range[1] ||
        termsAsNumbers(baseline.c.text) === termsAsNumbers(e.c.text)) {
      report.review.push({ ...detail, code: 'RECORDING_REVIEW',
        message: baseline.shot.id + ' 与 ' + e.shot.id + ' 录音文本不同。请核对编号、节选、表演与改动意图' });
      continue;
    }
    e.conflict = true;
    report.errors.push({ ...detail, code: 'REPLAY_CONTENT_MISMATCH', recording: id ?? firstId ?? null,
      expected: baseline.c.text, actual: e.c.text,
      message: e.shot.id + ' 标记重播 ' + baseline.shot.id + ' 的同一录音，但同一说话人的两次对白不同。请核对首播原词，或明确节选、篡改及不同声源的依据' });
  }
}

function inspectReplay(e, earlier, later, segment, report) {
  const words = e.c.text;
  const action = request.exec(words);
  if (!action || /不要|别|不用|不必|不想|(?<!能)不能|不许|不准|不让|无需|禁止|不再|没让|不肯|不会|没法/.test(words)) return;
  const recordings = earlier.filter(playback);
  const first = recordings.at(-1);
  const info = { field: cueField(e), request_shot: e.shot.id, request_cue: e.j, evidence_shot: first?.shot.id };
  const ask = reason => report.review.push({ ...info, shot: e.shot.id, code: 'REPLAY_REVIEW',
    message: e.shot.id + ' 提及重播，' + reason + '。请核对原声、回应与留白安排' });
  // Only a request made here creates an obligation. Quoting another person's
  // request, speculating or discussing a playback goes to manual review.
  const lead = words.slice(0,action.index).trim();
  if (!/^(?:请|麻烦|帮我|能不能|能否|能|可以|可不可以|[你您]|[给让]我|我[想要]|把(?:刚才)?[这那]?[一条段个]{0,2}(?:录音|语音|留言|音频)|[，, ]){0,12}$/u.test(lead) ||
      /了|过|按钮|键|功能|记录|出错|文件|失败|证明|为什么|什么用|有用|怎么可能/.test(words.slice(action.index + action[0].length)) || playback(e)) {
    return ask('未能确认本句是现场请求');
  }
  if (!first || e.notes.replay || uncertain(e) || uncertain(first) || first.c.range[1] > e.c.range[0] ||
      /如果|要是|假如|好像|上次|昨天|想起|之前|已经|刚刚|了[。！]?$/.test(words) ||
      recordings.some(r => r.c.speaker !== first.c.speaker || compact(r.c.text) !== compact(first.c.text))) {
    return ask('请求或此前录音不唯一');
  }
  const repeated = later.find(r => playback(r) && r.c.speaker === first.c.speaker &&
    recordId(r) === recordId(first) && !alternate.test(r.context) && !uncertain(r) &&
    compact(r.c.text) === compact(first.c.text) && r.c.range[0] >= e.c.range[1]);
  if (repeated) {
    report.dialogue.push({ ...info, code: 'REPLAY_MATCH', shot: repeated.shot.id, cue: repeated.j, evidence_cue: first.j,
      evidence_range: first.c.range, request_range: e.c.range, range: repeated.c.range,
      message: first.shot.id + ' 首播 → ' + e.shot.id + ' 请求 → ' + repeated.shot.id + ' 同人同词的重播计划' });
    return;
  }
  if (later.some(r => r.conflict)) return;
  const after = segment.filter(row => row.i > e.i);
  const target = after.find(({shot}) => /再[次度]?按|重播|回放|重放|同一录音|第二次|又响|按键|再次播放/.test(shot.motion + ' ' + shot.sound)) ?? after[0];
  const context = [e.context, ...after.slice(0, 2).map(row => row.context), target?.context,
    ...later.filter(r => r.i <= e.i + 2).map(r => (r.c.direction ?? '') + ' ' + r.c.text)].join(' ');
  if (refusal.test(context) || intent.test(context) || alternate.test(context) ||
      /(?:不|别|没法|不能|无法|不用)(?:再)?(?:放|播|回放|重播|重放)|休想|免谈|摇头.{0,7}(?:收|关|拒)/.test(context)) {
    return ask('可能明确拒绝、播放失败或有意留白');
  }
  if (later.some(r => playback(r) || compact(r.c.text) === compact(first.c.text)) ||
      (!target && (e.i !== segment.at(-1).i || segment.at(-1).boundary))) return ask('出现其他录音、说话人或非连续转场');
  const shot = target?.shot.id ?? e.shot.id;
  report.errors.push({ ...info, shot, field: 'shots.' + shot + '.cues', code: 'REPLAY_MISSING', evidence_cue: first.j,
    message: e.shot.id + ' 要求重播 ' + first.shot.id + ' 的录音，' + (target ? '请核对 ' + shot : '请求后已到场尾') +
      '。后续没有对应的第二条发声提示，按键、音效说明不能代替对白。请核实前版或注明拒绝、失败、留白的依据' });
}

// A note naming a shot applies to that shot. Unnumbered scene notes are
// evidence for a topic, never licence to suppress every check in the scene.
function authorNotes(plan) {
  const byShot = new Map(plan.shots.map(s => [s.id, []]));
  const unnumbered = [];
  for (const line of [...(plan.notes ?? []), plan.scene?.knowledge, plan.scene?.risks, plan.scene?.change]) {
    for (const note of line?.split(/[。！？；\n]/u) ?? []) {
      if (!note || !(intent.test(note) || perception.test(note) || alternate.test(note) || refusal.test(note))) continue;
      const named = [...byShot.keys()].filter(id => note.includes(id) &&
        (!/^[a-z0-9_-]+$/i.test(id) || note.match(/[a-z0-9_-]+/gi)?.includes(id)));
      if (named.length) for (const id of named) byShot.get(id).push(note);
      else if (!/^\s*[a-z]+[-_]?\d+\b/i.test(note)) unnumbered.push(note);
    }
  }
  const isAudio = /重播|重放|回放|再[次度]?[播放]|录音|语音|原声|音频|留言|第二遍|第二次/;
  return {
    forShot: id => byShot.get(id).join(' '),
    quote: unnumbered.some(n => !isAudio.test(n) &&
      /追问|数字|数量|试探|撒谎|说谎|诈问|误导|误引|听错|故意说|刻意说|假装|套话/.test(n)),
    replay: unnumbered.some(n => isAudio.test(n) && !/追问|错引/.test(n))
  };
}

// Presentation order within one continuous segment, not the story's chronology.
export function inspectDialogue(plan, report) {
  report.dialogue = [];
  const notes = authorNotes(plan);
  let segment = [];
  function flush(boundary) {
    if (!segment.length) return;
    segment.at(-1).boundary = boundary;
    const events = segment.flatMap(row => row.shot.cues.map((c,j) => ({
      ...row, c, j, context: row.context + ' ' + (c.direction ?? '')
    }))).sort((a,b) => a.c.range[0] - b.c.range[0]);
    checkRecordings(events, report);
    for (const [k,e] of events.entries()) {
      if (/[你您]|录音/.test(e.c.text)) inspectQuote(e, events[k-1], report);
      if (request.test(e.c.text)) inspectReplay(e, events.slice(0,k), events.slice(k+1), segment, report);
    }
    segment = [];
  }
  for (const [i,shot] of plan.shots.entries()) {
    if (shot.continuous === false) flush(true);
    segment.push({ shot, i, notes, context: description(shot) + ' ' + notes.forShot(shot.id) });
  }
  flush(false);
  report.ok = !report.errors.length;
  return report;
}

const shotById = (p,id) => p.shots.find(s => s.id === id);
function permitsCue(plan, shot, index, cue) {
  const refs = (plan.anchors ?? []).filter(a => a.shot === shot && a.field === 'cue' && a.cue === index);
  return refs.every(a => a.speaker === cue.speaker && a.quote === cue.text && a.basis === 'source' &&
    plan.source.sha256 && a.original.includes(cue.text));
}

function restoreReplay(plan, prior, issue) {
  const identity = plan.source.project_id ?? plan.workId;
  if (!prior || !identity || identity !== (prior.source.project_id ?? prior.workId) || !equal(plan.source, prior.source) ||
      !equal(plan.delivery, prior.delivery) || !equal(plan.cast, prior.cast)) return null;
  const target = shotById(plan, issue.shot);
  const previous = shotById(prior, issue.shot);
  const missing = issue.code === 'REPLAY_MISSING';
  if (!previous || previous.cues.length !== 1 || target.cues.length !== (missing ? 0 : 1) ||
      !equal({ ...previous, cues: target.cues }, target)) return null;
  const original = shotById(plan, issue.evidence_shot);
  const asked = shotById(plan, issue.request_shot);
  if (!equal(original, shotById(prior, original.id)) || (asked && !equal(asked, shotById(prior, asked.id)))) return null;
  const restored = previous.cues[0], first = original.cues[issue.evidence_cue];
  if (!missing && !equal({ ...target.cues[0], text: restored.text }, restored)) return null;
  for (const p of [plan, prior]) {
    if (!permitsCue(p, target.id, 0, restored) || !permitsCue(p, original.id, issue.evidence_cue, first) ||
        p.anchors?.some(a => a.shot === target.id && a.field === 'cue' && a.cue !== 0) ||
        (asked && !permitsCue(p, asked.id, issue.request_cue, asked.cues[issue.request_cue]))) return null;
  }
  if (restored.speaker !== first.speaker || restored.text !== first.text || restored.mode !== first.mode ||
      restored.bridge || restored.overlap || !playback({ shot: previous, c: restored }) ||
      restored.range[0] < (asked ? asked.cues[issue.request_cue] : first).range[1]) return null;
  const from = target.cues;
  target.cues = structuredClone(previous.cues);
  return { shot: target.id, field: issue.field, code: issue.code, evidence: [original.id, asked?.id, target.id].filter(Boolean),
    from: missing ? from : from[0].text, to: missing ? structuredClone(target.cues) : restored.text,
    reason: missing ? '按核过的同场前版恢复整条录音及原帧窗' : '首播与前版一致，仅恢复重播原词' };
}

// Work only on a copy. Never edit an anchor, a direction, or another occurrence.
export function proposeRepair(input, errors, prior) {
  const plan = structuredClone(input), edits = [];
  for (const issue of errors) {
    if (issue.code === 'REPLAY_MISSING' || issue.code === 'REPLAY_CONTENT_MISMATCH') {
      const edit = restoreReplay(plan, prior, issue);
      if (edit) edits.push(edit);
    }
    if (issue.code !== 'QUOTE_QUANTITY_MISMATCH') continue;
    const cue = shotById(plan, issue.shot).cues[issue.cue];
    const to = cue.text.slice(0, issue.offset) + issue.to + cue.text.slice(issue.offset + issue.from.length);
    const first = shotById(plan, issue.evidence_shot).cues[issue.evidence_cue];
    if (!permitsCue(plan, issue.shot, issue.cue, { ...cue, text: to }) ||
        !permitsCue(plan, issue.evidence_shot, issue.evidence_cue, first)) continue;
    edits.push({ shot: issue.shot, field: issue.field, code: issue.code, evidence: [issue.evidence_shot],
      from: cue.text, to, reason: '仅改紧邻原话有唯一同量词依据的数字' });
    cue.text = to;
  }
  return { plan, edits };
}
