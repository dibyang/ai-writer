import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { main } from '../lib/workspace.mjs';
import { packageFiles } from '../lib/tool-build.mjs';
import { ROOT, file, fixture, call, freeze, publishInput, state, sha } from './protection-fixture.mjs';

const cli = path.join(ROOT,'bin/ai-writer.mjs');
const run = (...args) => main(['drama', ...args]);
const pilot = () => run('example').plan;
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const snapshot = dir => Object.fromEntries(fs.readdirSync(dir).sort().map(k => [k,sha(fs.readFileSync(path.join(dir,k)))]));
function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'writer-drama-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true,maxRetries:5}));
  return (...pieces) => path.join(root,...pieces);
}
function launch(file, args, expected = 0) {
  const result = spawnSync(process.execPath, [file,'drama', ...args], {encoding:'utf8',timeout:30000});
  assert.equal(result.status, expected, result.stderr + result.stdout);
  return JSON.parse(result.stdout || result.stderr);
}
function review(report, i = 0) {
  const template = structuredClone(report.review_template);
  template.items = [{ ...template.items[i], reviewer:'合成纸评员', at:'2026-12-14T10:00:00+08:00', note:'保留此镜原话' }];
  return template;
}

test('A11 A12 A17 A29 从命令行单场导出，跨进程两次重开，拒绝覆盖和残缺版本', t => {
  const dir = sandbox(t);
  const { file:input, plan, guide } = launch(cli,['example']);
  assert.ok(fs.statSync(guide).isFile());
  assert.ok(fs.statSync(path.join(path.dirname(input),plan.source.file)).isFile());
  const before = sha(fs.readFileSync(input));
  const preview = launch(cli,['check','--input',input]);
  assert.equal(preview.version,null);
  assert.equal(preview.review_template,undefined);
  const out = dir('第一版');
  const result = launch(cli,['export','--input',input,'--out',out]);
  assert.equal(result.source_status,'unverified');
  assert.equal(result.adopted,null);
  const initial = snapshot(out);
  assert.deepEqual(Object.keys(initial),['plan.json','plan.md','review.md','revision.json']);
  for (let i=0;i<2;i++) {
    const loaded = launch(cli,['resume','--input',out]);
    assert.equal(loaded.next_shot,plan.shots[0].id);
    assert.equal(loaded.version,result.version);
    assert.deepEqual(loaded.plan,plan);
    assert.deepEqual(loaded.comments,[]);
  }
  launch(cli,['export','--input',input,'--out',out],2);
  assert.deepEqual(snapshot(out),initial);
  assert.equal(sha(fs.readFileSync(input)),before);
  assert.deepEqual(fs.readdirSync(dir()),['第一版']);
  fs.appendFileSync(dir('第一版','plan.md'),'改动');
  assert.throws(()=>run('resume','--input',out),{code:'DRAMA_REVISION'});
  fs.unlinkSync(dir('第一版','revision.json'));
  assert.throws(()=>run('resume','--input',out),{code:'ENOENT'});
});

test('A18 A44 竖屏四镜的原创合成稿按整数帧反复保存与读回，不套用样例时长和模板',t=>{
  const dir = sandbox(t);
  const p = {
    format:'short-drama-plan/1', workId:'雨后-1', title:'雨停', status:'plan_only',
    source:{type:'original',unit:'E5',scene:'S12',file:null,sha256:null},
    delivery:{width:1080,height:1920,fps:25,frames:29,audioHz:44100},
    frameConvention:'全局帧，含起不含止', budget:{paid:false,limit:null},
    checks:{technical:'untested',performance:'untested',audience:'untested'},
    set:{id:'巷口',blocking:'沿檐下从左往右',props:['水碗'],references:[]},
    scene:{change:'雨停了，碗里还在起小圈',timing:'视觉节奏草案',risks:'需试读时长'},
    cast:[], shots:[], missing:['原景待定'], renders:[]
  };
  const cuts = [0,6,13,20,29];
  for (const [i,action] of ['雨丝变疏','檐水渐断','一滴落入碗中','涟漪碰到碗边'].entries()) {
    p.shots.push({id:'檐下-'+i,range:cuts.slice(i,i+2),looks:[],visible:[],first:'雨巷一角',motion:action,
      cues:[],sound:'水声',in:'水碗在檐下',out:'水碗在檐下',cut:action});
  }
  let input = file(dir(),'合成稿.json',p);
  for (let i=0;i<3;i++) {
    const out = dir('异样本'+i);
    const saved = run('export','--input',input,'--out',out);
    assert.equal(saved.seconds,1.16);
    assert.deepEqual(run('resume','--input',out).plan,p);
    input = path.join(out,'plan.json');
  }
});

test('A28 A35 A36 单文件定位用原行、说话人和来源指纹。同文不能自动重绑',t=>{
  const dir = sandbox(t);
  const name = '1080p_24fps.md';
  const source = file(dir(),name,'林禾　能锁门了吗？\n周师傅　能锁门了吗？\n');
  const p = pilot();
  p.format='short-drama-plan/1';
  p.workId='车站';
  p.source = run('source','--unit','E01','--scene','S03','--source',source).source;
  p.shots[0].notes=['紧接 S02 的争执'];
  p.anchors=[{id:'问话',basis:'source',line:2,original:'周师傅　能锁门了吗？',
    shot:p.shots[0].id,field:'cue',cue:0,speaker:'ZH',quote:'能锁门了吗？'}];
  const input = file(dir(),'plan.json',p);
  const out = dir('导出');
  assert.equal(run('export','--input',input,'--out',out).errors[0].code,'SOURCE_REQUIRED');
  assert.ok(!fs.existsSync(out));
  const result = run('export','--input',input,'--out',out,'--source',source);
  assert.equal(result.source_status,'matched');
  const saved = run('resume','--input',out,'--source',source);
  assert.deepEqual(saved.plan.source,{type:'text',unit:'E01',scene:'S03',file:name,sha256:sha(fs.readFileSync(source))});
  assert.ok(!saved.review.some(x=>x.field==='anchors.问话'));
  assert.equal(run('resume','--input',out).source_status,'unverified');
  const before = snapshot(out);
  p.shots[0].cues[0].speaker='LH';
  let check=run('check','--input',file(dir(),'换人.json',p),'--source',source);
  assert.ok(check.review.some(x=>x.field==='anchors.问话'));
  file(dir(),name,'林禾　能锁门了吗？\n');
  check = run('resume','--input',out,'--source',source);
  assert.equal(check.ok,false);
  assert.equal(check.source_status,'stale');
  assert.equal(check.last_check,'matched');
  assert.equal(check.plan.anchors[0].line,2);
  assert.deepEqual(check.errors[0].shots,p.shots.map(s=>s.id));
  assert.equal(check.review_template,undefined);
  p.source.sha256 = sha(fs.readFileSync(source));
  assert.deepEqual(run('check','--source',source,'--input',file(dir(),'换指纹.json',p)).source_changes,['anchors.问话']);
  fs.unlinkSync(source);
  assert.equal(run('export','--input',input,'--source',source,'--out',dir('new')).errors[0].code,'SOURCE_CHANGED');
  assert.ok(!fs.existsSync(dir('new')));
  assert.deepEqual(snapshot(out),before);
});

test('A39 A46 A68 意见按版本、镜号和指纹绑定。换版、删镜和插镜后只读历史',t=>{
  const dir=sandbox(t);
  const p=pilot();
  p.workId='车站-合成';
  const input=file(dir(),'p.json',p);
  const prev=run('export','--input',input,'--out',dir('v1'));
  const notes=review(prev,1);
  const original=dir('v1');
  const bad = structuredClone(notes);
  bad.items[0].hash = '0'.repeat(64);
  assert.throws(()=>run('export','--input',input,'--out',dir('bad'),'--previous',original,
    '--reviews',file(dir(),'错.json',bad)),{code:'DRAMA_STALE_REVIEW'});
  const options=['--input',input,'--previous',original,'--reviews',file(dir(),'n.json',notes)];
  const recorded=run('export',...options,'--out',dir('v1n'));
  assert.equal(recorded.comments[0].current,true);
  assert.equal(recorded.version,prev.version);
  const before=snapshot(dir('v1n'));
  p.shots[1].motion+='稍停。';
  file(dir(),'p.json',p);
  assert.throws(()=>run('export',...options,'--out',dir('bad')),{code:'DRAMA_STALE_REVIEW'});
  assert.ok(!fs.existsSync(dir('bad')));
  const next=run('export','--input',input,'--previous',dir('v1n'),'--out',dir('v2'));
  assert.notEqual(next.version,prev.version);
  const reopened=run('resume','--input',dir('v2'));
  assert.deepEqual(reopened.impact,next.impact);
  assert.equal(reopened.parent,prev.version);
  const newNote=file(dir(),'v2-note.json',review(reopened,2));
  run('export','--input',input,'--previous',dir('v2'),'--reviews',newNote,'--out',dir('v2n'));
  const annotated=run('resume','--input',dir('v2n'));
  assert.equal(annotated.version,reopened.version);
  assert.equal(annotated.parent,prev.version);
  assert.deepEqual(annotated.impact,next.impact);
  assert.deepEqual(annotated.comments.map(c=>c.current),[false,true]);
  assert.equal(next.comments[0].current,false);
  assert.equal(next.adopted,null);
  const added={...p.shots[1],id:'E01-S01-01-补-2',range:[114,120]};
  p.shots[0].range[1]=114;
  p.shots.splice(1,0,added);
  file(dir(),'p.json',p);
  const v3=run('export','--input',input,'--previous',dir('v2'),'--out',dir('v3'));
  assert.equal(v3.impact.order_changed,true);
  for (let i=0;i<2;i++) {
    const reopened=run('resume','--input',dir('v3'));
    assert.deepEqual(reopened.plan.shots,p.shots);
    assert.equal(reopened.comments[0].shot,p.shots[2].id);
    assert.equal(reopened.comments[0].version,prev.version);
    assert.equal(reopened.comments[0].current,false);
  }
  p.shots.splice(1,1);
  p.shots[0].range[1]=120;
  p.shots[2].cues[1].text='刚来了一封。';
  file(dir(),'p.json',p);
  const v4=run('export','--input',input,'--previous',dir('v3'),'--out',dir('v4'));
  assert.deepEqual(v4.impact.removed,[added.id]);
  assert.deepEqual(v4.impact.cues,[p.shots[2].id]);
  assert.deepEqual(snapshot(dir('v1n')),before);
});

test('A29 A48 意见导入期间草稿另有编辑或暂存失败，保留旧目录、新编辑及原意见',t=>{
  const dir=sandbox(t);
  const input=file(dir(),'p.json',pilot());
  const prior=dir('已完成');
  const prev=run('export','--input',input,'--out',prior);
  const before=snapshot(prior);
  const notes=file(dir(),'n.json',review(prev));
  const originalWrite=fs.writeFileSync;
  const args=['export','--input',input,'--previous',prior,'--reviews',notes,'--out',dir('下一版')];
  for (const code of ['EIO','DRAMA_CHANGED']) {
    const write=t.mock.method(fs,'writeFileSync',function(filename,...rest) {
      if (path.basename(filename)==='review.md') {
        if (code==='EIO') throw Object.assign(new Error('模拟写入中断'),{code});
        originalWrite(input,'{"title":"另存中的本地改动"}');
      }
      return originalWrite(filename,...rest);
    });
    try { assert.throws(()=>run(...args),{code}); }
    finally { write.mock.restore(); }
    assert.deepEqual(snapshot(prior),before);
    assert.equal(fs.existsSync(dir('下一版')),false);
    assert.ok(!fs.readdirSync(dir()).some(k=>k.startsWith('.ai-writer-drama-')));
  }
  assert.equal(read(input).title,'另存中的本地改动');
  assert.deepEqual(read(notes),review(prev));
  assert.equal(run('resume','--input',prior).version,prev.version);
  file(dir(),'p.json',pilot());
  const result=run(...args);
  assert.equal(result.next_shot,pilot().shots[1].id);
  assert.equal(result.adopted,null);
});

for (const kind of ['screenplay','novel']) test('A06 A08 A28 A31 A49 '+kind+' 登记单元只读引用、作品外导出与受管手册',t=>{
  const {root,dir}=fixture(t,1,kind);
  const embedded=path.join(root,'.writer/tool/bin/ai-writer.mjs');
  const sample=launch(embedded,['example']);
  assert.ok(sample.guide.startsWith(path.join(root,'.writer','tool')));
  assert.ok(fs.statSync(sample.guide).isFile());
  assert.ok(fs.statSync(path.join(path.dirname(sample.file),sample.plan.source.file)).isFile());
  const before=state(root);
  const ref=path.join(root,before.units[0].draft);
  const original=fs.readFileSync(ref);
  const source=launch(embedded,['source','--project',root,'--unit','1','--scene','S01']);
  assert.equal(source.ok,true);
  assert.equal(source.source.type,kind);
  assert.equal(source.source.sha256,sha(original));
  assert.equal(source.source.project_id,before.project_id);
  const p=pilot();
  p.format='short-drama-plan/1';
  p.source=source.source;
  const input=file(dir,'独立计划.json',p);
  const args=['export','--project',root,'--input',input,'--out'];
  assert.throws(()=>run(...args,path.join(root,'制作')),/作品以外/);
  assert.equal(fs.existsSync(path.join(root,'制作')),false);
  const out=path.join(dir,'制作');
  const result=launch(embedded,[...args,out]);
  assert.equal(result.source_status,'matched');
  assert.equal(result.adopted,null);
  assert.deepEqual(state(root),before);
  assert.deepEqual(fs.readFileSync(ref),original);
  assert.throws(()=>run('check','--input',input,'--source',ref),/登记来源/);
  fs.appendFileSync(ref,'本地变化');
  const changed=run('resume','--input',out,'--project',root);
  assert.equal(changed.source_status,'stale');
  assert.equal(changed.ok,false);
  assert.deepEqual(state(root),before);
});

test('A28 已冻结的旧章只认实际消费版本。活设定漂移可定位，未来章改用新版不误伤旧章', t=>{
  const { root, dir } = fixture(t,1);
  const ref='设定/权威规则.md';
  const args=['source','--project',root,'--unit','1','--scene','S01'];
  const first=run(...args);
  const initial=fs.readFileSync(path.join(root,ref),'utf8');
  assert.equal(first.source.setting_refs[ref],sha(initial));
  const plan=pilot();
  plan.source=first.source;
  const input=file(dir,'plan.json',plan);
  const check=['check','--input',input,'--project',root];
  file(root,ref,'临时未登记改动');
  assert.deepEqual(run(...args).changes,[ref]);
  assert.deepEqual(run(...check).source_changes,[ref]);
  file(root,ref,initial);
  freeze(root,'RULE1');
  call(root,'source','publish',publishInput(root,'RULE1'));
  file(root,ref,'第二章起桥头加一座亭子');
  freeze(root,'RULE2');
  call(root,'source','publish',publishInput(root,'RULE2',2,'future'));
  assert.equal(run(...check).source_status,'matched');
  assert.deepEqual(run(...args).source,first.source);
  assert.equal(state(root).units[0].source_bindings[ref].version_id,'RULE1');
});

test('A27 A29 错时草稿给出建议仍禁止导出，完整交付目录不能再嵌套版本', t=>{
  const dir=sandbox(t);
  const p=pilot();
  const source=file(dir(),'draft.json',p);
  const v1=dir('v1');
  run('export','--input',source,'--out',v1);
  const original=snapshot(v1);
  assert.throws(()=>run('export','--input',source,'--out',dir('v1','嵌套')),/交付目录之外/);
  p.shots[1].range[1]+=12;
  file(dir(),'draft.json',p);
  const result=run('export','--input',source,'--previous',v1,'--out',dir('v2'));
  assert.equal(result.ok,false);
  assert.equal(result.retime_preview.frames,372);
  assert.equal(fs.existsSync(dir('v2')),false);
  assert.deepEqual(snapshot(v1),original);
  assert.deepEqual(read(source),p);
});

test('T02 T08 本地文本编码、日期、显式角色用途校验失败时无新交付',t=>{
  const dir=sandbox(t);
  const invalid=dir('invalid.txt');
  fs.writeFileSync(invalid,Buffer.from([0xff,0xfe,0xff]));
  assert.throws(()=>run('source','--source',invalid,'--unit','E01','--scene','S01'),{code:'DRAMA_ENCODING'});
  const p=pilot();
  p.shots[2].visible=['ZH'];
  p.shots[1].mentions=['LH'];
  const input=file(dir(),'p.json',p);
  const saved=run('export','--input',input,'--out',dir('v'));
  assert.ok(saved.usage.some(u=>u.kind==='mentions' && u.ref==='LH'));
  assert.ok(saved.review.some(r=>r.message.includes('未列入可见人物')));
  const notes=review(saved);
  notes.items[0].at='2026-02-30';
  assert.throws(()=>run('export','--previous',dir('v'),'--reviews',file(dir(),'notes.json',notes),
    '--input',input,'--out',dir('bad')), /日期/);
  assert.ok(!fs.existsSync(dir('bad')));
});

test('T01 T09 按需指引、随包资源、禁止写入的子命令和错误输入',t=>{
  const dir=sandbox(t);
  const required=['lib/drama-plan.mjs','lib/drama-report.mjs','lib/drama-dialogue.mjs','lib/drama.mjs','docs/short-drama.md',
    'examples/short-drama/pilot.json','examples/short-drama/01-directing.md'];
  const files=packageFiles(ROOT).files;
  for (const ref of required) assert.ok(files.some(x=>x.file===ref),ref);
  assert.ok(files.some(x=>x.group==='skills'&&x.file==='writer-screenplay/references/short-drama.md'));
  for (const name of ['project','screenplay']) {
    const text=fs.readFileSync(path.join(ROOT,'.agents/skills/writer-'+name+'/SKILL.md'),'utf8');
    assert.match(text,/纯剧本/);
    assert.match(text,/分镜/);
    assert.match(text,/排戏/);
    assert.match(text,/拍法复核/);
    assert.match(text,/抢话时点/);
  }
  assert.throws(()=>run('generate'));
  assert.throws(()=>run('example','--out',dir('bad')));
  assert.throws(()=>run('check','--input',run('example').file,'--out',dir('bad')));
  assert.throws(()=>run('source','--source','a','--project','b','--scene','s','--unit','1'));
  assert.throws(()=>run('export','--input',file(dir(),'bad.json','{'),'--out',dir('bad')),{code:'INVALID_JSON'});
  const p=pilot(); p.shots[1].range[0]=119;
  const invalid=file(dir(),'overlap.json',p);
  const bad=launch(cli,['export','--input',invalid,'--out',dir('bad')],1);
  assert.equal(bad.errors[0].code,'OVERLAP');
  assert.ok(!fs.existsSync(dir('bad')));
});
