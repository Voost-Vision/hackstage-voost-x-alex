import test from 'node:test';
import assert from 'node:assert/strict';
import {ArchiveRun} from '../archive.js';

// Only the DOM operations used by the archive status region.
function statusList() {
  const ownerDocument = {createElement(tag) {
    return {
      tag, ownerDocument, dataset:{}, children:[], text:'',
      get textContent() { return this.text+this.children.map(child=>child.textContent).join(''); },
      set textContent(value) {
        for (const child of [...this.children]) child.remove();
        this.text = value;
      },
      append(child) { child.remove(); this.children.push(child); child.parentNode = this; },
      prepend(child) { child.remove(); this.children.unshift(child); child.parentNode = this; },
      remove() {
        if (!this.parentNode) return;
        const siblings = this.parentNode.children;
        siblings.splice(siblings.indexOf(this),1);
        this.parentNode = null;
      },
    };
  }};
  return ownerDocument.createElement('div');
}

function laterRuns(list, count = 3) {
  for (let i=0; i<count; i++) {
    const notify = ArchiveRun.notice(list,'Simulare');
    notify('pending','Se deschide arhiva…');
    notify('saved','Salvat · complet','test-'+i);
  }
}

test('new runs preserve an earlier warning until the operator dismisses it', () => {
  const list = statusList(), notify = ArchiveRun.notice(list,'Cameră');
  notify('failed','Eroare de scriere pe disc','session-12345678',42);
  laterRuns(list,10);
  const warning = list.children.find(row=>row.dataset.state==='failed');
  assert.match(warning.textContent,/Cameră · Salvare eșuată · Eroare de scriere pe disc · 12345678 · 42 octeți/);
  const button = warning.children.at(-1);
  assert.equal(button.tag,'button');
  assert.equal(button.type,'button');
  button.onclick();
  notify('failed','Eroare de scriere pe disc','session-12345678',42);
  assert.equal(list.children.length,3);
  assert.ok(list.children.every(row=>row.dataset.state==='saved'));
});

test('old pending writes are counted and a late failure returns with its own details', async () => {
  const list = statusList(), reply = Promise.withResolvers(), sent = Promise.withResolvers();
  const run = new ArchiveRun({source:'demo',settings:{},elapsed:()=>0,notify:ArchiveRun.notice(list,'Simulare'),
    request:async path=>{
      if (!path) return {id:'old-test'};
      sent.resolve();
      return reply.promise;
    }});
  const done = run.finish('ended',true);
  await sent.promise;
  laterRuns(list);
  assert.ok(list.children.some(row=>row.dataset.state==='pending'));
  reply.reject(Error('Spațiu insuficient pe disc'));
  await done;
  const [warning,...recent] = list.children;
  assert.equal(warning.dataset.state,'failed');
  assert.match(warning.textContent,/Spațiu insuficient pe disc · old-test/);
  assert.equal(recent.length,3);
  assert.ok(recent.every(row=>row.dataset.state==='saved'));
});

test('a later verdict on a grouped run cannot decrement another pending count', () => {
  const list = statusList(), first = ArchiveRun.notice(list,'Cameră'), second = ArchiveRun.notice(list,'Simulare');
  first('pending','În lucru');
  second('pending','În lucru');
  laterRuns(list);
  first('saved','Salvat');
  first('pending','Se salvează verdictul…');
  first('failed','Verdict neconfirmat');
  const waiting = list.children.find(row=>row.dataset.summary==='pending');
  assert.equal(waiting.dataset.count,'1');
  second('saved','Salvat');
  assert.ok(!list.children.some(row=>row.dataset.state==='pending'));
  assert.match(list.children[0].textContent,/Verdict neconfirmat/);
});

test('a burst of pending and failed runs stays bounded and older failures can be acknowledged', () => {
  const list = statusList();
  const runs = Array.from({length:50},()=>ArchiveRun.notice(list,'Simulare'));
  for (const notify of runs) notify('pending','În lucru');
  assert.ok(list.children.length<=4);
  for (const notify of runs) notify('pending','Se finalizează');
  for (const notify of runs.slice(0,20)) notify('saved','Salvat');
  for (const notify of runs.slice(20)) notify('failed','Eroare');
  assert.equal(list.children.length,5);
  assert.ok(list.children.every(row=>row.dataset.state==='failed'));
  const summary = list.children.find(row=>row.dataset.summary==='failed');
  assert.match(summary.textContent,/\b26\b/);
  assert.equal(summary.children.filter(child=>child.tag==='button').length,1);
  summary.children.at(-1).onclick();
  assert.equal(list.children.length,4);
});

function reviews() {
  const states = [], writes = [];
  const run = new ArchiveRun({source:'demo',settings:{},elapsed:()=>1200,notify:state=>states.push(state),
    request:async (path,body)=>{
      if (!path || path.endsWith('/report')) return {id:'demo',archive:'pending'};
      const reply = Promise.withResolvers();
      writes.push({reply,report:structuredClone(body.report)});
      return reply.promise;
    }});
  run.event({verdict:null});
  run.event({verdict:null});
  const finished = run.finish('ended',true);
  return {run,states,writes,finished};
}

const saved = {id:'demo',bytes:0,status:'complete',archive:'saved'};
const settle = () => new Promise(resolve=>setImmediate(resolve));

test('verdicts made before dispatch share the write that contains both decisions', async () => {
  const {run,states,writes,finished} = reviews();
  const first = run.verdict(0,'verified'), last = run.verdict(1,'dismiss');
  await settle();
  assert.deepEqual(writes[0].report.events.map(e=>e.verdict),['verified','dismiss']);
  assert.equal(states.at(-1),'pending');
  writes[0].reply.resolve(saved);
  await Promise.all([finished,first,last]);
  assert.equal(writes.length,1);
  assert.equal(states.at(-1),'saved');
});

test('only the final acknowledged snapshot confirms verdicts made during successive writes', async () => {
  const {run,states,writes} = reviews();
  await settle();
  assert.equal(writes[0].report.events[0].verdict,null);
  const first = run.verdict(0,'verified');
  writes[0].reply.resolve(saved);
  await settle();
  assert.equal(writes[1].report.events[0].verdict,'verified');
  assert.equal(states.at(-1),'pending');
  const last = run.verdict(1,'dismiss');
  writes[1].reply.resolve(saved);
  await settle();
  assert.deepEqual(writes[2].report.events.map(e=>e.verdict),['verified','dismiss']);
  assert.ok(!states.includes('saved'));
  writes[2].reply.resolve(saved);
  await Promise.all([first,last]);
  assert.deepEqual(states.filter(state=>state!=='pending'),['saved']);
});

test('a malformed last confirmation cannot report the earlier snapshot as saved', async () => {
  for (const invalid of [{id:'other'},{bytes:1},{archive:'failed'},{status:'interrupted'}]) {
    const {run,states,writes} = reviews();
    await settle();
    const verdict = run.verdict(0,'verified');
    writes[0].reply.resolve(saved);
    await settle();
    writes[1].reply.resolve({...saved,...invalid});
    await verdict;
    assert.equal(states.at(-1),'failed');
    assert.ok(!states.includes('saved'));
  }
});

test('a failed post-stop write cannot be masked by a queued verdict', async () => {
  const {run,states,writes,finished} = reviews();
  await settle();
  writes[0].reply.resolve(saved);
  await finished;
  assert.equal(states.pop(),'saved');
  const first = run.verdict(0,'verified');
  await settle();
  const last = run.verdict(1,'dismiss');
  writes[1].reply.reject(Error('Sesiune indisponibilă'));
  await settle();
  assert.equal(writes.length,2);
  await Promise.all([first,last]);
  assert.equal(states.at(-1),'failed');
  assert.ok(!states.includes('saved'));
});
