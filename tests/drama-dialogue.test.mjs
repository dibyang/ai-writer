import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { main } from '../lib/workspace.mjs';
import { inspectDrama } from '../lib/drama-plan.mjs';
import { ROOT, file, sha } from './protection-fixture.mjs';

const example = path.join(ROOT, '.agents/skills/writer-screenplay/references/six-tickets.json');
const read = f => fs.readFileSync(f, 'utf8');
const parse = f => JSON.parse(read(f));
const draft = () => parse(example);
const check = p => inspectDrama(p);
const drama = (...args) => main(['drama', ...args]);
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'writer-drama-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return { pathFor: name => path.join(dir, name), put: (name,p) => file(dir,name,p) };
}
function cli(status, ...args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/ai-writer.mjs'), 'drama', ...args],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(r.status, status, (r.stdout + r.stderr).slice(0,800));
  return JSON.parse(r.stdout || r.stderr);
}

function dock() {
  const p = draft();
  p.title = '涨潮之前';
  p.workId = 'demo-crossing';
  p.source = { ...p.source, unit: 'E07', scene: 'pier' };
  p.scene = { location: '江边渡口', goal: '趁涨潮前把车渡过去', obstacle: '船长临时加价',
    knowledge: '当面播放预约录音', change: '船长放下跳板', timing: '试排', risks: '核对装载量' };
  p.cast = ['DR','CP'].map((id,i) => ({ ...p.cast[i], id, name: i ? '船长' : '司机',
    look: 'look-' + id, costume: '雨衣', voice: '克制' }));
  p.set = { id: 'river', blocking: '司机在岸上，船长在跳板旁', props: ['手机'], references: [] };
  p.notes = [];
  const state = ['车停码头','船长拦车','录音停下','司机举起手机','船长转过身','司机锁屏','跳板放下'];
  const rows = [
    ['gate', '船长抬手', '浪声'],
    ['clip', '司机播放预约录音', '手机外放录音 Z，第一次'],
    ['query', '司机指着第三辆车', '雨声'],
    ['again', '船长侧耳', '雨声'],
    ['echo', '司机再次按键', '手机外放同一录音 Z，第二次'],
    ['ramp', '船长推下拉杆', '金属碰撞声']
  ];
  p.shots = rows.map(([id,motion,sound],i) => ({
    id, range: p.shots[i].range, first: state[i], motion, sound, cut: '切向对方',
    visible: ['DR','CP'], looks: ['look-DR','look-CP'], props: ['手机'], in: state[i], out: state[i+1],
    dependsOn: i ? [rows[i-1][0]] : [], cues: []
  }));
  function cue(i,speaker,text,range,mode='onscreen') {
    p.shots[i].cues.push({ speaker, mode, text, range });
  }
  const line = '坐满三辆车，我就开船。';
  cue(1,'CP',line,[51,115],'offscreen');
  cue(2,'DR','你刚才说三辆，怎么还不走？',[128,181]);
  cue(3,'CP','请再播一次。',[223,255]);
  cue(4,'CP',line,[271,335],'offscreen');
  return p;
}

const breakQuote = p => { p.shots[2].cues[0].text = '您刚说八张，怎么不放？'; };
const omit = p => { p.shots[4].cues = []; };
const changeTrack = p => { p.shots[4].cues[0].text = '坐满五辆车，我就开船。'; };
const sameChecks = { technical: 'untested', performance: 'untested', audience: 'untested' };

test('真实命令在检查和交付时都能定位追问、重播和同一录音错词', t => {
  const {pathFor, put} = setup(t);
  for (const [base, edit, code, shot, source] of [
    [draft, breakQuote, 'QUOTE_QUANTITY_MISMATCH', 'A3', 'A2'],
    [draft, omit, 'REPLAY_MISSING', 'A5', 'A2'],
    [dock, changeTrack, 'REPLAY_CONTENT_MISMATCH', 'echo', 'clip']
  ]) {
    const p = base();
    assert.ok(check(p).ok);
    edit(p);
    const f = put('错误.json',p), dest = pathFor('不可写出'), inputHash = sha(read(f));
    for (const args of [['check'], ['export','--out',dest]]) {
      const r = cli(1,...args,'--input',f);
      assert.equal(r.ok,false);
      assert.equal(r.status,'plan_only');
      assert.equal(r.adopted,null);
      const issue = r.errors.find(x => x.code === code);
      assert.equal(issue.shot,shot);
      assert.equal(issue.evidence_shot,source);
      assert.ok(issue.message.includes(shot) && issue.message.includes(source));
      if (code === 'REPLAY_MISSING') assert.equal(issue.request_shot,'A4');
      assert.equal(sha(read(f)),inputHash);
      assert.equal(fs.existsSync(dest),false);
    }
  }
});

test('有依据才写新目录。两处错漏有一处未修则退回，预览不写，重开重查，保留意见历史', t => {
  const {pathFor, put} = setup(t);
  const old = pathFor('已核前版'), reviewed = pathFor('已评'), out = pathFor('新修订');
  const first = drama('export','--input',example,'--out',old);
  const notes = first.review_template;
  notes.items = [{...notes.items[0], reviewer:'合成',at:'2026-12-01',note:'仅纸评'}];
  drama('export','--input',example,'--previous',old,'--reviews',put('意见.json',notes),'--out',reviewed);
  const p = draft();
  breakQuote(p);
  omit(p);
  const f = put('双错.json',p), raw = read(f);
  const partial = cli(1,'repair','--input',f,'--out',out);
  assert.equal(partial.repair.edits.length,1);
  assert.equal(partial.repair.written,false);
  assert.deepEqual(partial.errors.map(x=>x.code),['REPLAY_MISSING']);
  assert.equal(fs.existsSync(out),false);
  const args = ['repair','--input',f,'--previous',reviewed];
  const preview = cli(0,...args);
  assert.equal(preview.repair.written,false);
  assert.equal(preview.version,null);
  assert.equal(preview.comments[0].current,false);
  assert.equal(preview.repair.edits.length,2);
  assert.equal(fs.existsSync(out),false);
  const result = cli(0,...args,'--out',out);
  assert.equal(result.repair.rechecked,true);
  assert.equal(result.repair.written,true);
  assert.equal(result.fingerprint,first.fingerprint);
  assert.notEqual(result.version,first.version);
  assert.equal(result.comments[0].current,false);
  assert.equal(result.next_shot,'A1');
  const after = cli(0,'resume','--input',out);
  assert.deepEqual(after.plan,draft());
  assert.deepEqual(after.plan.checks,sameChecks);
  assert.deepEqual(after.dialogue.map(x=>x.code), ['QUOTE_MATCH','REPLAY_MATCH']);
  assert.deepEqual(after.dialogue[1].evidence_range, [54,114]);
  assert.deepEqual(after.dialogue[1].request_range, [222,246]);
  assert.deepEqual(after.dialogue[1].range, [270,330]);
  assert.match(read(path.join(out,'review.md')),/A2 首播 → A4 请求 → A5/);
  assert.equal(after.parent,first.version);
  assert.equal(after.adopted,null);
  assert.deepEqual(after.repair,result.repair);
  assert.match(read(path.join(out,'review.md')), /离线修订记录/);
  assert.throws(()=>drama(...args,'--out',out), {code:'DRAMA_EXISTS'});
  assert.throws(()=>drama(...args,'--out',path.join(old,'nested')), {code:'DRAMA_INPUT'});
  assert.deepEqual(parse(path.join(reviewed,'plan.json')),draft());
  assert.equal(read(f),raw);
});

test('同音异量词、估数、多义、非连续、试探和说谎均保留给作者', t => {
  const {pathFor, put} = setup(t);
  const out = pathFor('不应生成');
  for (const [line, direction, first, discontinuous] of [
    ['您刚说八章，怎么不放？'], ['你刚才说八个人，怎么不放？'], ['你刚说八张，怎么不放？','这是试探'],
    ['您刚说八张，怎么不放？','在说谎'], ['您刚说八张，怎么不放？','故意诈问'],
    ['您刚说八张吗？'], ['您刚说八张，怎么不放？','', '凑齐六张或七张票，我就放。'],
    ['您刚说八张，怎么不放？','', '大概六张票就行。'], ['您刚说八张，怎么不放？','',null,true],
    ['您刚说８张，怎么不放？','插话'], ['您刚说六张，怎么不放？','', '凑齐６张票，我就放。']
  ]) {
    const p = draft(), cue = p.shots[2].cues[0];
    cue.text = line;
    if (direction) cue.direction = direction;
    if (first) for (const i of [1,4]) p.shots[i].cues[0].text = first;
    if (discontinuous) p.shots[2].continuous = false;
    const r = drama('repair','--input',put('待核.json',p),'--out',out);
    assert.ok(r.ok,JSON.stringify(r.errors));
    assert.equal(r.repair.edits.length,0);
    assert.equal(fs.existsSync(out),false);
  }
});

test('独立新稿按同场完整前版恢复错词。错说话人、首播变化、时间窗移动和原句冲突不可借用', t => {
  const {pathFor, put} = setup(t);
  const p = dock(), prev = pathFor('前版'), out = pathFor('新副本');
  const first = cli(0,'export','--input',put('基准.json',p),'--out',prev);
  const edited = dock();
  changeTrack(edited);
  const f = put('新稿.json',edited);
  assert.equal(cli(1,'repair','--input',f,'--out',out).repair.written,false);
  assert.equal(fs.existsSync(out),false);
  const result = cli(0,'repair','--input',f,'--previous',prev,'--out',out);
  assert.equal(result.repair.reference_version,first.version);
  assert.equal(result.repair.edits.length,1);
  assert.equal(result.repair.edits[0].field,'shots.echo.cues[0].text');
  assert.deepEqual(cli(0,'resume','--input',out).plan,p);
  assert.deepEqual(parse(f),edited);
  const args = ['--input',f,'--previous',prev,'--out',pathFor('不可改')];
  for (const mutate of [
    x=>{ x.shots[1].cues[0].text = '坐满九辆车，我就开船。'; },
    x=>{ x.shots[4].cues[0].range[0]++; },
    x=>{ x.shots[4].cues[0].speaker = 'DR'; },
    x=>{ x.shots[4].first = '手机已经换手'; },
    x=>{ x.anchors=[{id:'q',shot:'echo',field:'cue',cue:0,basis:'pending',speaker:'CP',quote:x.shots[4].cues[0].text}]; }
  ]) {
    const x = structuredClone(edited);
    mutate(x);
    put('新稿.json',x);
    const repair = drama('repair',...args);
    assert.equal(repair.repair.written,false);
    assert.equal(fs.existsSync(args.at(-1)),false);
  }
  put('新稿.json',{...edited,workId:'other'});
  assert.throws(()=>drama('repair',...args),{code:'DRAMA_INPUT'});
  put('新稿.json',edited);
  fs.appendFileSync(path.join(prev,'review.md'),'\n旧文件被改动');
  assert.throws(()=>drama('repair',...args),{code:'DRAMA_REVISION'});
  assert.equal(fs.existsSync(args.at(-1)),false);
});

test('明确拒绝、故障、悬停、节选与有意换声均不擅自恢复', t=>{
  const {pathFor, put} = setup(t);
  const prev = pathFor('前版'), out = pathFor('不可写出');
  drama('export','--input',put('基准.json',dock()),'--out',prev);
  for (const [edit, note] of [
    [omit,'司机摇头拒绝，关掉手机'],[omit,'手机没电，播放失败'],[omit,'此处刻意留白，下集再放'],
    [omit,'按键失灵，录音无法播放'],[omit,'听到半句被故意掐断'],
    [changeTrack,'录音遭篡改'],[changeTrack,'只播放剪辑节选'],[changeTrack,'放的是另一段录音'],
    [changeTrack,'只放后半句'],[changeTrack,'剪辑版，局部回放']
  ]) {
    const p=dock();
    edit(p);
    p.shots[4].notes=[note];
    const result=drama('repair','--input',put('待核.json',p),'--previous',prev,'--out',out);
    assert.ok(result.ok,note);
    assert.ok(result.review.some(x=>x.code?.endsWith('_REVIEW')),note);
    assert.equal(result.repair.edits.length,0);
    assert.equal(fs.existsSync(out),false);
  }
  const other = dock();
  changeTrack(other);
  other.shots[4].sound = '播放录音 Q，第二次';
  assert.ok(check(other).ok);
});

test('原始来源、结构和未实测边界在 repair 仍然生效',t=>{
  const {pathFor,put} = setup(t);
  const p = draft(), out=pathFor('不可写出');
  breakQuote(p);
  const origin=put('原文.md','凑齐六张票，我就放。');
  p.source=drama('source','--source',origin,'--unit','E02','--scene','S01').source;
  const args=['repair','--input',put('待审.json',p),'--out',out];
  const missing=drama(...args);
  assert.ok(missing.errors.some(x=>x.code==='SOURCE_REQUIRED'));
  put('原文.md','来源更新');
  const stale=drama(...args,'--source',origin);
  assert.ok(stale.errors.some(x=>x.code==='SOURCE_CHANGED'));
  assert.equal(stale.repair.edits.length,0);
  p.shots[1].range[0]+=5;
  put('待审.json',p);
  assert.ok(drama(...args).errors.some(x=>x.code==='GAP'));
  p.shots[1].range[0]-=5;
  p.checks.technical='passed';
  put('待审.json',p);
  assert.throws(()=>drama(...args),{code:'DRAMA_INVALID'});
  assert.equal(fs.existsSync(out),false);
});

test('只修一处数字，不改同字样动作和后文，重播时序按发声窗判断', t=>{
  const {pathFor,put} = setup(t);
  const p=dock();
  p.shots[2].cues[0].text='  你刚才说５辆，怎么还不走？';
  p.shots[2].motion='司机指着写有５辆的牌子';
  const expected=structuredClone(p);
  expected.shots[2].cues[0].text='  你刚才说三辆，怎么还不走？';
  const dir=pathFor('单改');
  const r=drama('repair','--input',put('错引.json',p),'--out',dir);
  assert.equal(r.repair.edits.length,1);
  assert.deepEqual(parse(path.join(dir,'plan.json')),expected);
  const same=dock();
  const request=same.shots[3].cues.pop();
  request.range=[264,270];
  same.shots[4].cues.push(request);
  assert.ok(check(same).ok);
  request.range=[336,354];
  assert.ok(check(same).errors.some(x=>x.code==='REPLAY_MISSING'));
});

test('备注按镜头和问题解释。A3 故意错引不能遮掉 A5 缺声，反之亦然', () => {
  const p = draft();
  breakQuote(p);
  omit(p);
  for (const note of ['A3 有意错引','这是试探，人物在说谎']) {
    p.notes = [note];
    assert.deepEqual(check(p).errors.map(x=>x.code),['REPLAY_MISSING']);
  }
  for (const note of ['A5 有意留白','回放失败，手机没电']) {
    p.notes = [note];
    assert.deepEqual(check(p).errors.map(x=>x.code),['QUOTE_QUANTITY_MISMATCH']);
  }
  p.notes = ['A30 试探','A50 有意留白'];
  assert.equal(check(p).errors.length,2);
  const other=dock();
  changeTrack(other);
  other.notes = ['录音被人动过手脚'];
  assert.ok(check(other).ok);
});

test('明确的数量引用需同一对象。复述、反问和设备中断不硬套请求', () => {
  for (const text of ['刚才您说九张票，为什么？','您刚刚说的是８张，怎么不放？','你刚说十张票！']) {
    const p=draft();
    p.shots[2].cues[0].text=text;
    assert.equal(check(p).errors[0].code,'QUOTE_QUANTITY_MISMATCH');
  }
  for (const text of ['刚才您说九张桌子，为什么？','您刚才说的是八章？','你刚说八张票吗？']) {
    const p=draft();
    p.shots[2].cues[0].text=text;
    assert.ok(check(p).ok);
  }
  for (const words of ['能再给我放一遍吗？','请把刚才那条录音再放一遍。','重新放一遍。']) {
    const p=draft();
    omit(p);
    p.shots[3].cues[0].text=words;
    assert.equal(check(p).errors[0].code,'REPLAY_MISSING');
    p.shots[4].sound='电池耗尽';
    assert.ok(check(p).ok);
  }
  for (const words of ['他刚才要求重播。','别再放一遍。','再放一遍能证明什么？','回放过一次了。']) {
    const p=draft();
    omit(p);
    p.shots[3].cues[0].text=words;
    assert.ok(check(p).ok);
  }
});

test('已核来源须支持改词。首播或重播任一原文锚冲突均不生成副本', t=>{
  const {pathFor,put} = setup(t), p=dock();
  const first=p.shots[1].cues[0].text;
  const altered='坐满五辆车，我就开船。';
  const src=put('预约留言.md',[first,first,altered].join('\n'));
  p.source=drama('source','--source',src,'--unit','E07','--scene','pier').source;
  p.anchors=['clip','echo'].map((shot,i)=>({id:'ref'+i,shot,cue:0,speaker:'CP',
    field:'cue',basis:'source',line:i+1,original:first,quote:first}));
  const prev=pathFor('无误前版');
  assert.ok(drama('export','--input',put('原计划.json',p),'--source',src,'--out',prev).ok);
  const input=put('新计划.json',p);
  changeTrack(p);
  const args=['repair','--input',input,'--previous',prev,'--source',src];
  for (const i of [0,1]) {
    const conflict=structuredClone(p);
    Object.assign(conflict.anchors[i],{line:3,original:altered,quote:altered});
    put('新计划.json',conflict);
    const r=drama(...args,'--out',pathFor('禁止'));
    assert.equal(r.source_status,'matched');
    assert.equal(r.ok,false);
    assert.equal(r.repair.edits.length,0);
    assert.equal(fs.existsSync(pathFor('禁止')),false);
  }
  put('新计划.json',p);
  const saved=drama(...args,'--out',pathFor('修正'));
  assert.ok(saved.ok && saved.repair.written && saved.repair.rechecked);
  assert.equal(saved.source_status,'matched');
  assert.deepEqual(parse(pathFor('修正/plan.json')),parse(pathFor('原计划.json')));
});
