'use strict';
// Preparation on a controller must never take over an occupied screen.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));
const source = require('node:fs').readFileSync(require.resolve('../web/motion/remote-prep.js'), 'utf8');

async function check() {
  let dialog, stale = false;
  const commands = [], opened = [], notices = [];
  const ctx = {
    window: {
      NaBisRemote: {request: id => opened.push(id)},
      NaBisLibrary: {failure: () => '', retry: async () => ({id:'retry'})},
    },
    document: {
      createElement() {
        const nodes = {};
        return {
          setAttribute(){}, showModal(){}, remove(){dialog = null;},
          querySelector(key){return nodes[key] ||= {};},
        };
      },
      body: {append(node){dialog = node;}},
    },
    tr: s => s, esc: s => s, icon: () => '', guard: f => f,
    notify: s => notices.push(s), preparationMessage: () => '', downloadLabel: () => '',
    live:true, display:false, song:null, data:{tv:{screen:'screen'}, jobs:[]},
    byId:{song:{}, retry:{}},
    control: (...args) => commands.push(args),
    command: async (...args) => {commands.push(args); return {stale};},
  };
  vm.runInNewContext(source, ctx);
  const prep = ctx.window.NaBisRemotePrep;
  const begin = () => prep.begin('song', {title:'title'}, 'screen');
  const finish = (id = 'song') => {
    ctx.data.jobs = [{id, state:'done'}];
    return prep.sync();
  };
  async function expectCommands(...ops) {
    await tick();
    assert.deepEqual(commands.map(c => c[0]), ops);
    for (const [op,id,value,extra] of commands) {
      if (op === 'dismiss') continue;
      assert.equal(extra.screen,'screen');
      assert.equal(value,null);
      assert.equal(id,'song');
      if (op === 'play') assert.equal(extra.ifIdle,true);
    }
    commands.length = 0;
  }
  assert(begin());
  assert(!dialog.innerHTML.includes('remoteKeys'));
  prep.sync(); // a poll from before the request
  ctx.data.jobs = [{id:'song',state:'working',progress:45}];
  prep.sync();
  assert.equal(dialog.querySelector('progress').value,45);
  await expectCommands('stage_prepare');
  ctx.data.tv.id = 'other';
  await finish();
  assert(!dialog && !begin());
  delete ctx.data.tv.id;
  await expectCommands('stage_hide');

  assert(begin());
  await expectCommands('stage_prepare');
  dialog.querySelector('.dismissPrep').onclick();
  await finish();
  await expectCommands('stage_hide');
  assert(begin());
  await expectCommands('stage_prepare');
  await dialog.querySelector('.cancelPrep').onclick();
  await finish();
  await expectCommands('dismiss','stage_hide');
  assert(begin());
  await expectCommands('stage_prepare');
  stale = true;
  await finish();
  assert.equal(opened.length,0);
  await expectCommands('play','stage_hide');
  stale = false;
  assert(begin());
  await expectCommands('stage_prepare');
  ctx.data.jobs = [{id:'song',state:'error'}];
  prep.sync();
  await expectCommands('stage_hide');
  await dialog.querySelector('[data-act=retry]').onclick();
  await tick();
  await finish('retry');
  await finish('retry');
  await tick();
  assert.deepEqual(opened,['retry']);
  assert.deepEqual(commands.map(c => c[0]),['stage_prepare','play']);
  assert.deepEqual(commands[1].slice(0,3),['play','retry',null]);
  assert.equal(commands[1][3].screen,'screen');
  assert.equal(commands[1][3].ifIdle,true);
  assert.equal(notices.length,2);
  commands.length = 0;

  // Minimize while the preview is in flight. Its delayed response must
  // not reorder the hide after a new scene, nor trigger automatic play.
  let release;
  ctx.command = (...args) => {
    commands.push(args);
    if (!release) return new Promise(resolve => { release = resolve; });
  };
  assert(begin());
  await tick();
  prep.close();
  assert(begin());
  await expectCommands('stage_prepare');
  release();
  await expectCommands('stage_hide','stage_prepare');
  prep.close();
  await expectCommands('stage_hide');

  // Losing the animation request must not block a subsequent play.
  ctx.command = async (...args) => {
    commands.push(args);
    if (args[0] === 'stage_prepare') throw new Error('brief network outage');
  };
  assert(begin());
  await tick();
  await finish();
  await expectCommands('stage_prepare','play');
  assert.deepEqual(opened,['retry','song']);
}

async function checkMirror() {
  const log = [];
  let accept, shown, intro, next = 0;
  const ctx = {
    window:{
      NaBisRemote:{request:id => log.push(['controls',id])},
      Encore:{
        nextInstrument:() => 'drums',
        begin(info) { intro = info; return ++next; },
        progress(value,_,id) { log.push(['progress',id,value]); },
        reveal(id,open) { log.push(['reveal',id]); shown = open; return Promise.resolve().then(open); },
        close(id) {log.push(['close',id]);},
      },
    },
    live:true, display:false, song:null, data:{tv:{screen:'tv'},jobs:[]},
    byId:{song:{title:'Song',artist:'Artist'}}, guard:fn => fn, tr:s => s,
    preparationMessage:() => 'working', downloadLabel:() => '',
    command(op,id,_,opts) {
      log.push([op,id,opts]);
      if (op==='play') return new Promise(resolve => {accept=resolve;});
    },
    notify:msg => log.push(['notice',msg]),
  };
  vm.runInNewContext(source,ctx);
  const prep = ctx.window.NaBisRemotePrep, point = {x:.2,y:.7,width:200,height:50};
  const ready = prep.play('song',point);
  assert(prep.presenting());
  assert.equal(intro.silent,true);
  assert.equal(intro.instrument,'drums');
  assert.equal(intro.ready,true);
  assert.equal(intro.origin.x,.2);
  assert.equal(log[0][2].origin.width,undefined);
  assert.equal(log[0][2].instrument,'drums');
  assert.equal(log[0][2].ifIdle,false);
  assert.equal(shown,undefined);
  ctx.data.tv.id='song';
  prep.sync();
  accept({ok:true});
  await ready;
  assert.deepEqual(log.map(x=>x[0]),['play','reveal','controls','close']);
  assert(!prep.presenting());
  prep.play('song',point);
  assert.equal(next,1);
  delete ctx.data.tv.id;
  log.length=0;
  assert(prep.begin('song',ctx.byId.song,'tv',point));
  await tick();
  assert.equal(log[0][2].instrument,'drums');
  assert.equal(intro.silent,true);
  const job={id:'song',state:'working',progress:48};
  ctx.data.jobs=[job];
  prep.sync();
  assert.deepEqual(log[1],['progress',2,48]);
  job.state='done';
  const result=prep.sync();
  assert.equal(log[2][2].ifIdle,true);
  assert.equal(log[2][2].instrument,'drums');
  accept({ok:true});
  await result;
  assert.equal(next,2,'do not restart the mirror on completion');
  assert.deepEqual(log.map(x=>x[0]),['stage_prepare','progress','play','reveal','controls','close']);
  log.length=0;
  const interrupted = prep.play('song',point);
  ctx.data.tv.screen='elsewhere';
  prep.sync();
  accept({ok:true});
  await interrupted;
  assert.deepEqual(log.map(x=>x[0]),['play','close']);
  const rejected = prep.play('song',point);
  accept({stale:true});
  await rejected;
  assert(!prep.presenting());
  assert(!log.some(x=>x[0]==='controls'));
}

function checkDisplay(host) {
  let scene = null, serial = 0, releases = 0;
  const fade = () => {};
  const timers = new Map(), progress = [];
  const job = {id:'one',title:'Title',artist:'Artist',state:'working',progress:45};
  const ctx = {
    flags:{host},
    window:{EncoreSound:{release(){releases++; return fade;}},Encore:{
      begin(info) {
        assert.equal(scene,null);
        assert.equal(info.title,job.title);
        assert.equal(info.artist,job.artist);
        assert.equal(info.silent,!host);
        assert.equal(info.fadeSound,host ? fade : undefined);
        assert.equal(info.model,'');
        return scene = ++serial;
      },
      active:id => id === scene,
      progress:(...args) => progress.push(args),
      close(id) {if (id === scene) scene = null;},
    }},
    preparationMessage: () => 'working', downloadLabel: () => 'download',
    live:true, display:true, song:null, preparation:null,
    pollSession:{screen:'tv'}, data:{tv:{screen:'tv'},jobs:[job]},
    setTimeout(fn,ms){timers.set(fn,ms); return fn;},
    clearTimeout(fn){timers.delete(fn);},
  };
  vm.runInNewContext(source,ctx);
  const prep = ctx.window.NaBisRemotePrep;
  const start = () => prep.receive({op:'stage_prepare',id:job.id});
  const hide = id => prep.receive({op:'stage_hide',id});
  prep.sync(); // polling alone must never start a background scene
  assert.equal(scene,null);
  for (const [key,value] of [['display',false],['song',{}],['preparation',{}],['live',false]]) {
    const old = ctx[key];
    ctx[key] = value;
    start();
    assert.equal(scene,null);
    ctx[key] = old;
  }
  ctx.pollSession.loading = {};
  start();
  assert.equal(scene,null);
  delete ctx.pollSession.loading;
  start();
  assert.equal(scene,1);
  assert.deepEqual(progress.pop(),[45,'working',1,'download']);
  start();
  hide('other');
  job.progress = 80;
  prep.sync();
  assert.deepEqual(progress.pop(),[80,'working',1,'download']);
  job.state = 'done';
  prep.sync();
  prep.sync();
  assert.equal(timers.size,1);
  assert.equal(prep.take(job.id),1);
  assert.equal(releases,host ? 1 : 0,'start the preparation sound once, even across a handover');
  assert.equal(timers.size,0);
  hide(job.id);
  prep.close();
  assert.equal(scene,1); // player owns this scene now
  assert.equal(prep.take(job.id),null);
  ctx.window.Encore.close(1);
  job.state = 'working';
  start();
  assert.equal(prep.take('other'),null);
  assert.equal(scene,null);
  start();
  hide(job.id);
  assert.equal(scene,null);
  for (const invalidate of [
    () => {job.cancel = true;}, () => {job.state = 'error';}, () => {ctx.data.jobs = [];},
    () => {ctx.pollSession = {screen:'tv'};}, () => {ctx.data.tv = null;},
    () => {ctx.data.tv.screen = 'other';}, () => {ctx.song = {};},
    () => {ctx.pollSession.loading = {};}, () => {ctx.display = false;},
  ]) {
    start();
    assert(scene);
    invalidate();
    prep.sync();
    assert.equal(scene,null);
    Object.assign(job,{cancel:false,state:'working'});
    Object.assign(ctx,{song:null,display:true,pollSession:{screen:'tv'},data:{tv:{screen:'tv'},jobs:[job]}});
  }
  start();
  job.state = 'done';
  prep.sync();
  const [[expire,ms]] = timers;
  assert(ms >= 1000 && ms < 10000);
  expire();
  assert.equal(scene,null);
  assert.equal(timers.size,0);
  assert.equal(releases,host ? serial : 0);
}
checkDisplay(true);
checkDisplay(false);
Promise.all([check(),checkMirror()]).catch(error => {console.error(error); process.exitCode = 1;});
