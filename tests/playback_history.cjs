'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../web/main.js'), 'utf8');
const part = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));

// Use the same on-screen commands for a paired TV and the desktop player.
async function check(paired) {
  const queue = [], requests = [];
  const ctx = {
    display:false, flags:{host:true}, client:'screen', newClient:()=>'new-screen',
    window:{NaBisSidebar:{}}, data:{queue, tv:null}, byId:{a:{},b:{},c:{},d:{}},
    song:null, loadNo:1, preparation:null, AbortController,
    audio:{paused:true, currentTime:0, async play(){this.paused=false;}},
    tr:String, guard:f=>f, updatePlay(){}, poll(){}, notify(){}, enterPlayer(){},
    stopSong(){ctx.loadNo++;ctx.song=null;},
    async loadSong(id, scene, ver) {
      if (id==='failed') {ctx.stopSong();throw Error('load failed');}
      ctx.song={id,duration:90};
      ctx.audio.paused=id==='blocked';
      ctx.audio.currentTime=0;
      return ver;
    },
    async command(op, id, value, options) {
      requests.push(op);
      if (op==='next') {
        if (ctx.playbackState().mode==='shuffle') assert.equal(options.shuffle,true);
        return queue.length ? {id:queue[0],ticket:'ticket'} : {id:''};
      }
      assert.equal(op,'finish_next');
      assert.equal(options.started,true);
      assert.equal(id,queue.shift());
    },
    $:()=>({}),slider(){},pauseVocal(){},clamp:(n,a,b)=>Math.max(a,Math.min(n,b)),drawCue(){},showHUD(){},
  };
  vm.runInNewContext([
    part('let pollSession =','async function poll('),
    part('let advancing =','async function loadSong('),
    part('function seek(seconds)','function setVolume('),
    part('async function receive(','audio.onseeking ='),
  ].join('\n'),ctx);
  if(paired) ctx.setDisplay(true, 'screen');
  const event = (op, value) => ({op,value,id:ctx.song?.id,playback:ctx.loadNo,screen:'screen'});
  const next = () => paired ? ctx.receive(event('skip')) : ctx.advance();
  const previous = () => paired ? ctx.receive(event('previous')) : ctx.advance(-1);
  const mode = value => paired ? ctx.receive(event('mode',value)) : ctx.setPlaybackMode(value);
  const state = ctx.playbackState;
  const play = id => paired ? ctx.receive({op:'play',screen:'screen',id}) : ctx.choose(id);
  await play('a');
  assert.equal(state().hasPrevious,false);
  await play('blocked');
  await assert.rejects(play('failed'),/load failed/);
  await play('b');
  assert.equal(state().hasPrevious,true);
  const stale = event('previous');
  await play('c');
  queue.push('d');
  if (paired) {
    await ctx.receive(stale);
    assert.equal(ctx.song.id,'c');
    ctx.audio.currentTime = 8.5;
    await ctx.receive(event('jump',10));
    assert.equal(ctx.audio.currentTime,18.5);
    await ctx.receive(event('jump',42));
    assert.equal(ctx.audio.currentTime,18.5);
    ctx.audio.currentTime=1;
    await ctx.receive(event('jump',-10));
    assert.equal(ctx.audio.currentTime,0);
    ctx.audio.currentTime=85;
    await ctx.receive(event('jump',10));
    assert.equal(ctx.audio.currentTime,90);
  }
  await previous();
  assert.equal(ctx.song.id,'b');
  await previous();
  assert.equal(ctx.song.id,'a');
  assert.equal(state().hasPrevious,false);
  delete ctx.byId.b;
  await next();
  assert.equal(ctx.song.id,'c','skip deleted history rows');
  assert.deepEqual(requests,[],'Back and Forward must never consume the queue');
  await mode('repeat');
  const playback=ctx.loadNo;
  ctx.audio.currentTime=90;
  ctx.audio.paused=true;
  await ctx.audio.onended();
  assert.equal(ctx.loadNo,playback);
  assert.equal(ctx.audio.paused,false);
  assert.equal(ctx.audio.currentTime,0);
  assert.deepEqual(queue,['d']);
  await next();
  assert.equal(ctx.song.id,'d','manual Next overrides repeat');
  assert.deepEqual(requests,['next','finish_next']);
  await mode('shuffle');
  assert.equal(state().mode,'shuffle');
  queue.push('a');
  await next();
  assert.equal(ctx.song.id,'a');
  await ctx.audio.onended();
  assert.equal(ctx.song.id,'c','the library shuffle round includes songs played from the queue');
  await next();
  assert.notEqual(ctx.song.id,'c','a new round avoids an immediate repeat');
  queue.push('d');
  await next();
  assert.equal(ctx.song.id,'d','new queue entries have priority');
  await previous();
  ctx.byId.manual = {};
  await play('manual');
  await mode('order');
  queue.push('c');
  await next();
  assert.equal(ctx.song.id,'c','a new manual selection clears forward navigation');
  assert.deepEqual(queue,[]);
  await mode('stop');
  queue.push('manual','c');
  await next();
  assert.equal(ctx.song.id,'manual','manual Next stays available with autoplay off');
  const count=requests.length;
  await ctx.audio.onended();
  assert.equal(ctx.song,null);
  assert.equal(requests.length,count,'do not reserve or consume anything at the end');
  assert.deepEqual(queue,['c']);
  assert.equal(state().mode,'stop');
  await ctx.advance('queue');
  assert.equal(ctx.song.id,'c');
  assert.deepEqual(queue,[]);
  ctx.setDisplay(!paired,'other',true);
  assert.equal(state().mode,'order');
  assert.equal(state().hasPrevious,false);
  assert.equal(ctx.song.id,'c');
}
// Real poll, transport and scene ownership, with only the audio device,
// animation drawing and HTTP requests replaced. No actual library is touched.
async function checkWait(paired) {
  const queue=[], jobs=[], events=[], loaded=[], scenes=[], updates=[], notices=[], reservations=[];
  let releases=0;
  const fade=()=>{};
  let opened, status, waitForResume;
  const ctx=vm.createContext({
    display:false, client:'screen', newClient:()=>'other', live:true, flags:{host:true},
    data:{queue,jobs,tv:null}, byId:{a:{},b:{}}, song:null, loadNo:1, preparation:null,
    audio:{paused:true, currentTime:0, pause(){this.paused=true;},async play(){this.paused=false;},
      removeAttribute(){},load(){}},
    film:{pause(){},removeAttribute(){},load(){}}, player:{classList:{remove(){}}},
    window:{NaBisSidebar:{},EncoreSound:{release(){releases++;return fade;}},Encore:{
      begin(info){scenes.push(info);return opened=scenes.length;},
      close(id){if(id==null||id===opened) opened=null;},
      active:id=>id===opened,progress(...args){updates.push(args);},
    }},
    AbortController, tr:String, guard:f=>f, enterPlayer(){}, clearVocal(){}, minimize(){},
    updatePlay(){}, render(){}, async followPreparation(){}, notify:m=>notices.push(m),
    connectDesktopSound(){}, $:()=>({}),slider(){},pauseVocal(){},clamp:(n,a,b)=>Math.max(a,Math.min(n,b)),
    drawCue(){},showHUD(){}, volume:1,vocalLevel:0,lyricsShift:0,videoShift:0,
    preparationMessage:j=>j.msg,downloadLabel:j=>j.download_percent+'%',
    async api(op,body){
      assert.equal(op,'poll');
      status=body.status;
      return {display:ctx.display,queue,jobs,tv:ctx.display?{screen:'screen'}:null,events:events.splice(0)};
    },
    async command(op,id,value,opts){
      if(op==='finish_next'){
        reservations.push([id,opts.started]);
        if(opts.started) queue.splice(queue.indexOf(id),1);
        return;
      }
      assert.equal(op,'next');
      assert.equal(opts.reserve,true);
      if(opts.resume){
        assert.equal(opts.resume,'token-'+id);
        assert.ok(queue.includes(id)&&ctx.byId[id]);
        if(waitForResume) await waitForResume;
      } else {
        assert.equal(opts.waitForJob,true);
        id=queue.find(key=>key!==opts.skipWaiting);
        if(!id) return {id:''};
        if(!ctx.byId[id]) return {id:'',pending:true,waiting:id,token:'token-'+id};
      }
      return {id,ticket:'lease-'+id};
    },
    async loadSong(id,scene,ver){
      loaded.push([id,scene]);
      if(scene!=null) assert.equal(opened,scene);
      ctx.window.Encore.close(scene);
      ctx.song={id,duration:90};
      Object.assign(ctx.audio,{ended:false,paused:false,currentTime:0});
      return ver;
    },
  });
  vm.runInContext([
    part('let pollSession =','function showGate()'),
    part('function stopSong(','async function loadSong('),
    part('function toggle()','function setVolume('),
    part('async function receive(','audio.onseeking ='),
  ].join('\n'),ctx);
  if(paired) ctx.setDisplay(true,'screen');
  const poll=async()=>{
    await ctx.poll();
    await vm.runInContext('pollSession.commands',ctx);
    await new Promise(resolve=>setImmediate(resolve));
  };
  const add=id=>{
    queue.push(id);
    const job={id,title:'song '+id,artist:'artist',state:'working',progress:14,msg:'preparing',download_percent:7};
    jobs.push(job);
    return job;
  };
  const finish=job=>{job.state='done';ctx.byId[job.id]={};};
  const first=add('first');
  queue.push('a');
  await ctx.advance('queue');
  await poll();
  assert.equal(loaded.length,0,'never jump over a pending song');
  assert.equal(scenes.length,1);
  assert.equal(scenes[0].title,'song first');
  assert.equal(scenes[0].silent,!paired);
  assert.equal(scenes[0].fadeSound,paired ? fade : undefined);
  assert.equal(scenes[0].model,'');
  assert.deepEqual(updates.at(-1),[14,'preparing',1,'7%']);
  assert.equal(status.id,'first');
  assert.equal(status.loading,true,'a remote can stop even a queue started from idle');
  queue.reverse();
  Object.assign(first,{progress:70,msg:'vocals',download_percent:95});
  await poll();
  assert.deepEqual(updates.at(-1),[70,'vocals',1,'95%']);
  finish(first);
  await poll();
  assert.deepEqual(loaded,[['first',1]]);
  assert.deepEqual(queue,['a']);
  await ctx.advance();
  await ctx.advance(-1);
  await ctx.advance();
  assert.deepEqual(loaded.slice(1).map(s=>s[0]),['a','first','a']);
  assert.equal(scenes.length,1,'ready next, back and forward have no intro');
  assert.equal(releases,paired ? 1 : 0,'no duplicate sound when the queue wait finishes');
  const ready=add('ready');
  finish(ready);
  await ctx.audio.onended();
  assert.equal(scenes.length,1,'preparation completed before its turn');
  const pending=add('pending');
  ctx.setPlaybackMode('shuffle');
  await ctx.audio.onended();
  assert.equal(scenes.length,2,'shuffle waits for queued work before library fallback');
  assert.equal(ctx.audio.paused,true);
  finish(pending);
  if(paired) events.push({op:'stop',screen:'screen',id:'ready',playback:ctx.loadNo});
  else ctx.stopSong();
  await poll();
  assert.equal(ctx.song,null,'stop wins even in the completion poll');
  assert.deepEqual(queue,['pending']);
  ctx.setPlaybackMode('order');
  await ctx.advance('queue');
  assert.equal(scenes.length,2,'explicit queue start skips ready intro');
  const removed=add('removed');
  await ctx.advance();
  queue.shift();
  finish(removed);
  await poll();
  assert.equal(ctx.song.id,'pending');
  assert.equal(opened,null);
  const cancelled=add('cancelled');
  await ctx.advance();
  cancelled.cancel=true;
  queue.shift();
  await poll();
  assert.equal(opened,null);
  const failed=add('failed');
  queue.push('b');
  await ctx.advance();
  Object.assign(failed,{state:'error',msg:'failed'});
  queue.shift();
  await poll();
  assert.equal(ctx.song.id,'b');
  assert.deepEqual(notices,['failed']);
  const skipped=add('skipped');
  queue.push('a');
  await ctx.advance();
  await ctx.advance();
  assert.deepEqual(queue,['skipped']);
  assert.equal(ctx.song.id,'a');
  await ctx.advance();
  await ctx.toggle();
  finish(skipped);
  await poll();
  assert.equal(ctx.song.id,'a','resuming the previous track cancels pending auto-start');
  assert.equal(ctx.audio.paused,false);
  queue.shift();
  const delayed=add('delayed');
  await ctx.advance();
  finish(delayed);
  let resume;
  waitForResume=new Promise(resolve=>{resume=resolve;});
  const resuming=ctx.followQueueWait();
  ctx.setDisplay(!paired,'other',true);
  resume();
  await resuming;
  assert.equal(ctx.song.id,'a');
  assert.equal(opened,null);
  assert.deepEqual(reservations.at(-1),['delayed',false],'release a stale lease after changing screens');
}
Promise.all([check(false),check(true),checkWait(false),checkWait(true)]).then(
  () => console.log('Local and paired playback history, relative seeks, shuffle, repeat and queue priority OK'),
  e=>{console.error(e);process.exitCode=1;},
);
