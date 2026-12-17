import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { inspectDrama, fingerprint } from '../lib/drama-plan.mjs';
import { comparePlans, retimePreview, planMarkdown, reviewMarkdown } from '../lib/drama-report.mjs';

const original = fs.readFileSync(new URL('../examples/short-drama/pilot.json', import.meta.url), 'utf8');
function sample(change = () => {}) {
  const p = JSON.parse(original);
  change(p, ...p.shots);
  return p;
}
const first = 'E01-S01-01', middle = 'E01-S01-02', last = 'E01-S01-03';
function broken(change, code, field) {
  const p = sample(change);
  const r = inspectDrama(p);
  assert.equal(r.ok, false);
  const issue = r.errors.find(x => x.code === code);
  assert.ok(issue, JSON.stringify(r.errors));
  if (field) assert.equal(issue.field, field);
  return issue;
}

test('A11 A12 A14 A15 A17 A40 《末班信》原计划、人物与造型、空值及四组缺口原样保留', () => {
  const p = sample();
  const r = inspectDrama(p);
  assert.equal(r.ok, true);
  assert.deepEqual(p, sample());
  assert.equal(r.seconds, 15);
  assert.equal(p.delivery.fps, 24);
  assert.deepEqual(r.timeline.map(x => x.range), [[0,120],[120,204],[204,360]]);
  assert.deepEqual(r.timeline.flatMap(x => x.cues.map(c => c.range)), [[62,102],[248,275],[290,332]]);
  assert.deepEqual(p.checks, { technical:'untested', performance:'untested', audience:'untested' });
  assert.equal(r.status, 'plan_only');
  assert.deepEqual(p.budget, { paid:false, limit:null });
  assert.equal(p.source.sha256, null);
  assert.deepEqual(p.renders, []);
  assert.equal(p.missing.length, 4);
  assert.deepEqual(p.shots[1].looks, []);
  assert.deepEqual(p.cast.map(x => [x.id, x.look, x.status]), [['LH','LH-work-01','draft'],['ZH','ZH-work-01','draft']]);
  assert.ok(!r.usage.some(u => u.kind === 'visible'));
  assert.ok(r.review.some(x => x.shot === first && x.field.endsWith('.looks')));
  const doc = planMarkdown(p,r);
  for (const s of p.shots) for (const text of [s.id, s.first, s.motion, s.sound, s.in, s.out, s.cut, ...s.cues.map(c => c.text)]) {
    assert.ok(doc.includes(text), text);
  }
  for (const text of [p.set.id,p.set.blocking,...p.set.props,...p.missing,...p.cast.map(c=>c.voice)]) assert.ok(doc.includes(text));
  assert.equal(fingerprint({ ...p, title: p.title }), r.fingerprint);
});

test('A13 A16 拒绝重号、未知版本、错误引用和越界的执行状态', () => {
  for (const [edit, field] of [
    [(p,a,b,c) => c.id = b.id, 'shots[2].id'],
    [p => p.format = 'future', 'format'],
    [p => p.checks.audience = 'approved', 'checks.audience'],
    [p => p.status = 'accepted', 'status'],
    [p => p.renders.push('clip'), 'renders'],
    [p => p.budget.paid = true, 'budget'],
    [p => p.budget.limit = 1, 'budget'],
    [p => p.source.file = '../other.md', 'source.file'],
    [p => p.format = 'short-drama-plan/1', 'workId'],
    [p => p.cast[0].status = 'chosen', 'cast.LH.status'],
    [p => p.source.url = 'other', 'source.url']
  ]) assert.throws(() => inspectDrama(sample(edit)), { code: 'DRAMA_INVALID', field });
  assert.equal(broken((p,a,b,c) => c.looks.push('unknown'), 'UNKNOWN_REF', 'shots.'+last+'.looks').shot, last);
  assert.equal(broken((p,a,b,c) => c.cues[0].speaker = 'other', 'UNKNOWN_SPEAKER', 'shots.'+last+'.cues[0].speaker').shot, last);
});

test('A19–21 逐帧定位相邻缺口、重叠与越界，错误不改草稿', () => {
  for (const [start, code, range] of [[119,'OVERLAP',[119,120]], [121,'GAP',[120,121]]]) {
    const p = sample((p,a,b) => b.range[0] = start);
    const copy = structuredClone(p);
    const r = inspectDrama(p);
    assert.equal(r.errors.length, 1);
    assert.deepEqual([r.errors[0].code,r.errors[0].previous,r.errors[0].next,r.errors[0].range], [code,first,middle,range]);
    assert.deepEqual(p, copy);
  }
  for (const span of [[-1,120],[120,120],[3.5,120],[340,361],[1],null]) {
    const issue = broken((p,a) => a.range = span, 'RANGE', 'shots.'+first+'.range');
    assert.equal(issue.shot, first);
  }
  broken((p,a) => a.range[0] = 1, 'GAP');
  broken(p => p.delivery.frames = 361, 'GAP');
});

test('A27 只拉长中镜时也能给出总帧数与下游位移，错误草稿仍阻断', () => {
  const p = sample((p,a,b) => b.range[1] += 12);
  const report = inspectDrama(p);
  assert.equal(report.ok,false);
  const preview = retimePreview(p,report);
  assert.equal(preview.frames,372);
  assert.deepEqual(preview.shifts,[{shot:last,frames:12,range:[216,372],suggested_cues:[[260,287],[302,344]]}]);
  assert.deepEqual(p.shots[2].range,[204,360]);
  assert.equal(p.delivery.frames,360);
  p.shots[1].range[1] = -1;
  assert.equal(retimePreview(p,inspectDrama(p)),undefined);
});

test('A22 A23 A45 A62–64 跨镜、重叠说话、叠层与无对白窗口均独立于主画面', () => {
  const p = sample();
  const r = inspectDrama(p);
  assert.deepEqual(r.timeline[2].cues[0].local,[44,71]);
  assert.deepEqual(r.timeline[2].without_dialogue,[[204,248],[275,290],[332,360]]);
  assert.deepEqual(r.timeline[0].without_dialogue.at(-1),[102,120]);
  assert.ok(!r.review.some(x => x.shot === first && x.field.endsWith('.cues[0]')));
  const [a,b,c] = p.shots;
  a.cues[0].mode = 'onscreen';
  assert.ok(inspectDrama(p).review.some(x => x.shot === first && x.message.includes('开口者')));
  a.cues[0].range[1] = 125;
  assert.equal(inspectDrama(p).errors[0].code, 'CUE_RANGE');
  a.cues[0].bridge = true;
  c.cues[1].range[1] = 360;
  b.notes = ['仅作提示，不开口'];
  b.transition = '声音先行，画面叠化待核';
  c.cues.push({speaker:'ZH',mode:'offscreen',range:[264,286],text:'什么？'});
  assert.ok(inspectDrama(p).review.some(x => x.message.includes('同时发声')));
  c.cues[2].overlap = true;
  p.overlays = [{id:'提前的字幕', range:[150,203], text:'又来了一封。'}];
  const changed = inspectDrama(p);
  assert.equal(changed.ok,true);
  assert.equal(changed.seconds,15);
  assert.deepEqual(changed.timeline[1].without_dialogue, [[125,204]]);
  assert.deepEqual(changed.timeline[2].without_dialogue, [[204,248],[286,290]]);
  assert.ok(changed.review.some(x => x.field === 'overlays.提前的字幕'));
  assert.ok(changed.review.some(x => x.field === 'shots.'+middle+'.transition'));
  assert.equal(changed.timeline[1].cues.length,0);
  assert.match(planMarkdown(p,changed),/备注（不表演）　仅作提示/);
  c.cues[0].range = [0,1];
  c.cues[0].bridge = true;
  assert.equal(inspectDrama(p).errors[0].code,'CUE_RANGE');
});

test('A24 A25 A41 非结构化连续性留待人核，明确道具状态码只在连续镜比较', () => {
  for (const text of ['信封未出现','蓝信封封口向上仍在台面']) {
    const p = sample((p,a,b,c) => c.in = text);
    const r = inspectDrama(p);
    assert.equal(r.ok,true);
    const ask = r.review.find(x => x.field === 'shots.'+last+'.in');
    assert.deepEqual([ask.previous,ask.before,ask.after],[middle,p.shots[1].out,text]);
    assert.ok(reviewMarkdown({ ...r, comments:[], next:'核对' }).includes(text));
  }
  const p = sample((p,a,b,c) => {
    b.props = ['蓝信封']; c.props = ['蓝信封'];
    b.states = {in:{},out:{蓝信封:'上'}};
    c.states = {in:{蓝信封:'上'},out:{}};
  });
  const next = structuredClone(p);
  next.shots[1].states.out.蓝信封 = '下';
  assert.equal(inspectDrama(next).errors[0].code,'PROP_STATE');
  next.shots[2].states.in.蓝信封 = '下';
  assert.deepEqual(comparePlans(p,next).changed,[middle,last]);
  next.shots[2].continuous = false;
  next.shots[2].states.in.蓝信封 = '另一天';
  assert.equal(inspectDrama(next).ok,true);
  next.shots[2].props = [];
  assert.equal(inspectDrama(next).errors[0].code,'UNBOUND_PROP');
});

test('A26 A27 A41 A68 局部替换、延长、声线及单字变化保留最小影响范围', () => {
  const p = sample();
  let r = comparePlans(p, sample((p,a,b) => b.first += '投口不动。'));
  assert.deepEqual(r.changed,[middle]);
  assert.deepEqual(r.boundaries, [[first,middle],[middle,last]]);
  assert.deepEqual(r.cues,[]);
  r = comparePlans(p, sample((p,a,b,c) => {
    b.range[1] += 12;
    c.range = [216,372];
    p.delivery.frames = 372;
  }));
  assert.deepEqual(r.shifts,[{shot:last,frames:12,suggested_cues:[[260,287],[302,344]]}]);
  assert.equal(r.duration_delta,12);
  r = comparePlans(p, sample(p => p.cast[1].voice = '更轻'));
  assert.deepEqual(r.changed,[first]);
  assert.deepEqual(r.cues,[first]);
  r = comparePlans(p, sample((p,a,b,c) => c.cues[1].text = '刚来了一封。'));
  assert.deepEqual(r.changed,[last]);
  assert.deepEqual(r.cues,[last]);
});

test('A36 A45 全场和镜内备注分开读回，不扩展来源、对白或原作事实', () => {
  const p = sample();
  p.notes = ['承接 S02 的争执，仅供调度。'];
  p.shots[1].notes = ['提醒录音。'];
  const r = inspectDrama(p);
  assert.equal(r.ok,true);
  assert.equal(r.timeline[1].cues.length,0);
  const page = planMarkdown(p,r);
  assert.ok(page.includes('全场备注（不表演）　承接 S02 的争执'));
  assert.ok(page.includes('备注（不表演）　提醒录音'));
  assert.equal(comparePlans(sample(),p).source_changed,false);
  assert.equal(comparePlans(sample(),p).notes_changed,true);
  p.notes = '不是数组';
  assert.throws(()=>inspectDrama(p),{field:'notes'});
});

test('A37 A43 原动作未覆盖与新增建议均列人工复核，不改动原场', () => {
  const p = sample();
  p.anchors = [{id:'停步',basis:'source',line:6,original:'周师傅停住，门缝里的光没再变窄。',shot:last,field:'motion',quote:'周停步'}];
  assert.ok(!inspectDrama(p).review.some(x=>x.field==='anchors.停步'));
  p.shots[2].motion = '林禾拆信。';
  p.shots[2].cut = '林禾低头';
  p.anchors.push({id:'拆信',basis:'pending',shot:last,field:'motion',quote:'林禾拆信'});
  const r = inspectDrama(p);
  assert.equal(r.ok,true);
  assert.equal(r.seconds,15);
  assert.ok(r.review.some(x=>x.field==='anchors.停步' && x.message.includes('未覆盖')));
  assert.ok(r.review.some(x=>x.field==='anchors.拆信' && x.message.includes('待作者确认')));
  p.anchors[1].line = 6;
  assert.throws(()=>inspectDrama(p), {field:'anchors.拆信'});
});

test('A42 A47 连读坐标、未知引用、上游变化和循环依赖', () => {
  const p = sample();
  p.groups = [{id:'末段',shots:[middle,last]}];
  const group = inspectDrama(p).groups[0];
  assert.deepEqual(group,{id:'末段',offset:120,shots:[{id:middle,local:[0,84]},{id:last,local:[84,240]}]});
  p.groups[0].shots.reverse();
  assert.equal(inspectDrama(p).errors[0].code,'GROUP');
  broken((p,a)=>a.dependsOn=['缺失'],'UNKNOWN_REF');
  const cycle = broken((p,a,b)=>{a.dependsOn=[middle];b.dependsOn=[first];},'CYCLE');
  assert.deepEqual(cycle.blocked,[first,middle]);
  const withDeps = sample((p,a,b,c)=>{b.dependsOn=[first];c.dependsOn=[middle];});
  const revised = structuredClone(withDeps);
  revised.shots[0].motion += '向后看。';
  assert.deepEqual(comparePlans(withDeps,revised).dependents,[middle,last]);
});
