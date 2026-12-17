import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { main } from '../lib/workspace.mjs';
import { ROOT, file, fixture, sha } from './protection-fixture.mjs';

const refs = '.agents/skills/writer-screenplay/references';
const checklist = path.join(ROOT, refs, 'episode-review.md');
const example = path.join(ROOT, refs, 'six-tickets.json');
const read = f => fs.readFileSync(f, 'utf8');
const fresh = () => JSON.parse(read(example));
const drama = (...args) => main(['drama', ...args]);
const shot = (p, id) => p.shots.find(s => s.id === id);
const untested = { technical: 'untested', performance: 'untested', audience: 'untested' };

test('随附工具在作品根可找到本版复核单和合成计划，保留作者的根指引', t => {
  const { root } = fixture(t, 0, 'screenplay');
  const custom = file(root, refs + '/episode-review.md', '合成作者自己的复审约定');
  const cli = path.join(root, '.writer/tool/bin/ai-writer.mjs');
  function invoke(...args) {
    const r = spawnSync(process.execPath, [cli, 'drama', ...args],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  const help = invoke('--help');
  assert.match(help, /示例参数：drama example/);
  const { guide, file: pilot } = JSON.parse(invoke('example'));
  assert.ok(JSON.parse(invoke('check', '--input', pilot)).ok);
  const tool = path.dirname(path.dirname(guide));
  assert.equal(tool, path.join(root, '.writer/tool'));
  assert.match(read(guide), /references\/episode-review\.md/);
  for (const original of [checklist, example]) {
    assert.equal(read(path.join(tool, refs, path.basename(original))), read(original));
  }
  const check = JSON.parse(invoke('check', '--input', path.join(tool, refs, 'six-tickets.json')));
  assert.equal(check.ok, true);
  assert.equal(check.status, 'plan_only');
  assert.equal(check.seconds, 18);
  assert.equal(check.adopted, null);
  assert.equal(read(custom), '合成作者自己的复审约定');
});

test('《六张票》交接表逐镜对齐。片头和片尾单列，回放占两个不同窗口', () => {
  const p = fresh(), report = drama('check', '--input', example);
  assert.ok(report.ok);
  assert.equal(report.source_status, 'unverified');
  assert.deepEqual(p.checks, untested);
  assert.deepEqual(p.budget, { paid: false, limit: null });
  assert.deepEqual(p.renders, []);
  const rows = read(checklist).split(/\r?\n/).filter(line => /^\| A\d+ \|/.test(line));
  assert.equal(rows.length, 6);
  assert.equal(rows.length, p.shots.length);
  for (const [i, s] of p.shots.entries()) {
    const [, id, interval, , sound] = rows[i].split('|').map(text => text.trim());
    assert.equal(id, s.id);
    assert.equal(interval, '[' + s.range.join(',') + ')');
    for (const cue of s.cues) assert.ok(sound.includes(cue.text), s.id);
  }
  const plays = p.shots.flatMap(s => s.cues).filter(c => c.mode === 'offscreen');
  assert.equal(plays.length, 2);
  assert.equal(plays[0].text, plays[1].text);
  assert.deepEqual(plays.map(c => c.range), [[54,114], [270,330]]);
  assert.equal(48 + p.delivery.frames + 72, 552);
  assert.equal(48 + shot(p, 'A5').range[0], 312);
});

test('缺少铺垫或只有播放动作时，保留缺失的原句定位，不能拿另一次同文作证', t => {
  const { dir } = fixture(t, 0, 'screenplay');
  const p = fresh(), line = '录音「凑齐六张票，我就放。」';
  const source = file(dir, '原场.md', [line, '梁叔「再放一遍。」', line].join('\n'));
  p.source = drama('source', '--unit', 'E02', '--scene', 'S01', '--source', source).source;
  p.anchors = ['A2', 'A5'].map((id, i) => ({
    id, basis: 'source', original: line, line: 1 + 2 * i, shot: id, field: 'cue',
    quote: '凑齐六张票，我就放。', speaker: 'L', cue: 0
  }));
  const base = path.join(dir, '前版');
  const saved = drama('export', '--source', source, '--input', file(dir, '计划.json', p), '--out', base);
  assert.ok(saved.ok);
  const missing = r => r.review.filter(x => x.field.startsWith('anchors.')).map(x => x.shot);
  assert.deepEqual(missing(saved), []);
  for (const id of ['A2', 'A5']) {
    const edit = structuredClone(p), s = shot(edit, id);
    if (id === 'A2') s.cues[0].text = '凑齐了就放。';
    else {
      s.motion = '阿遥按键，梁叔看表';
      s.sound = '只有室内声';
      s.cues = [];
    }
    const r = drama('check', '--previous', base, '--source', source, '--input', file(dir, id + '.json', edit));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some(x => x.code === (id === 'A2' ? 'REPLAY_CONTENT_MISMATCH' : 'REPLAY_MISSING')));
    assert.deepEqual(missing(r), [id]);
    assert.deepEqual(r.impact.cues, [id]);
    assert.ok(r.impact.dependents.includes(id === 'A2' ? 'A3' : 'A6'));
    assert.equal(r.impact.duration_delta, 0);
    assert.equal(r.adopted, null);
  }
});

test('压短的试音稿可检查，比较前版须列出删去的辩解、重播及相邻切点', t => {
  const { dir } = fixture(t, 0, 'screenplay');
  const prev = path.join(dir, '正片');
  assert.ok(drama('export', '--input', example, '--out', prev).ok);
  const p = fresh();
  p.shots = p.shots.filter(s => !['A3','A5'].includes(s.id));
  let cursor = 0;
  for (const s of p.shots) {
    const offset = cursor - s.range[0];
    s.range = s.range.map(f => f + offset);
    for (const c of s.cues) c.range = c.range.map(f => f + offset);
    s.dependsOn = s.dependsOn.filter(k => shot(p, k));
    cursor = s.range[1];
  }
  p.delivery.frames = cursor;
  p.notes = ['配音试验，仅听选段，未交整集'];
  const trial = drama('check', '--previous', prev, '--input', file(dir, '试音.json', p));
  assert.equal(trial.ok, false);
  assert.ok(trial.errors.some(x => x.code === 'REPLAY_MISSING'));
  assert.equal(trial.status, 'plan_only');
  assert.equal(trial.adopted, null);
  assert.equal(cursor, 240);
  assert.deepEqual(trial.impact.removed, ['A3','A5']);
  assert.deepEqual(trial.impact.lost_speech.map(x=>x.shot), ['A3','A3','A5']);
  assert.ok(trial.review.some(x=>x.code==='PACKAGING_CHANGED'));
  assert.equal(trial.review.filter(x=>x.code==='SPEECH_CHANGED').length,3);
  assert.equal(trial.impact.duration_delta, -192);
  assert.ok(trial.impact.boundaries.some(([a,b]) => a === 'A4' && b === 'A6'));
  const review = read(path.join(prev, 'review.md'));
  assert.match(review, /追问.*铺垫.*重播/);
  assert.match(review, /片头片尾.*整集复审.*相邻集/);
});

test('同名同长的新稿要重新复核。嘴动、喘息、遮挡与切点提示均不能自动判为实测', t => {
  const { dir } = fixture(t, 0, 'screenplay');
  const out = name => path.join(dir, name);
  const first = drama('export', '--input', example, '--out', out('初版'));
  const notes = first.review_template;
  notes.items = [{ ...notes.items.find(x => x.shot === 'A5'), reviewer: '合成纸评',
    at: '2026-12-01T09:00:00+08:00', note: '回查切点和声音，未见成片' }];
  const reviews = file(dir, '纸评.json', notes);
  assert.ok(drama('export', '--input', example, '--previous', out('初版'), '--reviews', reviews,
    '--out', out('带意见')).comments[0].current);
  const input = out('待审.json');
  const cases = ['开口无声，回听原轨是否漏词', '自然喘息，保留反应', '脸被遮挡，无法判断口型', '查剪口两侧闪帧、残音和尾字'];
  for (const [i, hint] of cases.entries()) {
    const p = fresh();
    shot(p, 'A5').notes = [hint];
    file(dir, '待审.json', p);
    const dest = out('新版' + i);
    const save = drama('export', '--previous', out('带意见'), '--input', input, '--out', dest);
    assert.ok(save.ok);
    assert.notEqual(save.fingerprint, first.fingerprint);
    assert.notEqual(save.version, first.version);
    const result = drama('resume', '--input', dest);
    assert.equal(result.comments[0].current, false);
    assert.equal(result.next_shot, 'A1');
    assert.equal(result.adopted, null);
    assert.equal(result.status, 'plan_only');
    assert.deepEqual(result.plan.checks, untested);
    assert.equal(result.impact.duration_delta, 0);
    assert.deepEqual(result.impact.boundaries, [['A4','A5'],['A5','A6']]);
    assert.ok(read(path.join(dest, 'plan.md')).includes(hint));
  }
  assert.throws(() => drama('export', '--previous', out('带意见'), '--input', input,
    '--reviews', reviews, '--out', out('错用旧意见')), { code: 'DRAMA_STALE_REVIEW' });
  assert.equal(fs.existsSync(out('错用旧意见')), false);
  assert.equal(drama('resume','--input',out('带意见')).comments[0].current, true);
});
