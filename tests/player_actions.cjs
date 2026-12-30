'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../web/main.js'), 'utf8');
const part = (start,end) => src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));

async function test() {
  const calls = [];
  let resolveNext, keydown;
  const stage = {tagName:'SECTION', classList:{remove(){}}, closest:()=>null};
  const ctx = {
    window:{addEventListener:(name,fn)=>{ if (name==='keydown') keydown=fn; }},
    document:{body:{classList:{contains:()=>false}}},
    player:stage, active:()=>true, display:false, loadNo:1, preparation:null, pollSession:{}, data:{tv:null},
    song:{id:'local'}, audio:{currentTime:12,paused:true,pause(){},removeAttribute(){},load(){}},
    film:{pause(){},removeAttribute(){},load(){}}, volume:.9,
    $:()=>({hidden:true}), tr:String, clearVocal(){}, minimize(){}, showHUD(){},
    command:op=>{assert.equal(op,'next');return new Promise(resolve=>{resolveNext=resolve;});},
    choose:id=>calls.push(['choose',id]), poll:()=>calls.push('poll'),
    playSong:id=>calls.push(['play',id]), toggle:()=>calls.push('toggle'),
    seek:t=>calls.push(['seek',t]), setVolume:v=>calls.push(['volume',v]),
    notify:message=>calls.push(message),
  };
  vm.runInNewContext(part('function stopSong(', 'async function choose(') +
    part('async function receive(', 'audio.onpause =') +
    part("window.addEventListener('keydown',", 'async function init('),ctx);
  for (const id of ['next','']) {
    const request = ctx.advance();
    ctx.stopSong();
    resolveNext({id});
    await request;
    assert.deepEqual(calls,[], 'a late reply cannot reopen or close the stage');
  }
  const valid = ctx.advance();
  resolveNext({id:'next'});
  await valid;
  assert.deepEqual(calls.splice(0),[['choose','next'],'poll']);

  for (const pending of [true,false]) {
    ctx.song={id:'local'};
    ctx.audio.ended=false;
    const manual=ctx.advance();
    resolveNext({id:'',pending});
    await manual;
    assert.deepEqual(calls.splice(0),[pending?'Песни в очереди ещё готовятся':'В очереди пока нет песен']);
    assert.equal(ctx.song.id,'local');
    assert.equal(ctx.audio.currentTime,12);
    ctx.audio.ended=true;
    const ended=ctx.advance();
    resolveNext({id:'',pending});
    await ended;
    assert.equal(ctx.song,null,'an unfinished queue cannot keep an ended song on stage');
    assert.deepEqual(calls.splice(0),pending?['Песни в очереди ещё готовятся']:[]);
  }
  ctx.audio.ended=false;

  const outcomes=[];
  const {choose,command}=ctx;
  let requests=0;
  ctx.command=(op,id,value,extra)=>{
    if(op==='finish_next') {
      outcomes.push([id,extra.ticket,extra.started]);
      return;
    }
    assert.equal(op,'next');
    assert.equal(extra.reserve,true);
    requests++;
    return new Promise(resolve=>{resolveNext=resolve;});
  };
  ctx.choose=async id=>{ctx.song={id};return ++ctx.loadNo;};
  const first=ctx.advance();
  await ctx.advance();
  assert.equal(requests,1);
  resolveNext({id:'a',ticket:'1'});
  await first;
  assert.deepEqual(calls.splice(0),['poll']);
  const cancelled=ctx.advance();
  ctx.stopSong();
  resolveNext({id:'a',ticket:'2'});
  await cancelled;
  ctx.choose=async()=>{throw new Error('test media error');};
  const failed=ctx.advance();
  resolveNext({id:'a',ticket:'3'});
  await assert.rejects(failed,/media error/);
  assert.deepEqual(outcomes,[['a','1',true],['a','2',false],['a','3',false]]);
  Object.assign(ctx,{choose,command});

  const button = {tagName:'BUTTON',closest:()=>button};
  const range = {tagName:'INPUT',type:'range',closest:()=>range};
  const press = (key,target,defaultPrevented=false) =>
    keydown({key,target,defaultPrevented,preventDefault(){ calls.push('prevented'); }});
  for (const control of [button,range]) {
    for (const key of [' ','ArrowDown','ArrowUp','ArrowLeft','ArrowRight']) press(key,control);
  }
  press('ArrowUp',stage,true);
  assert.deepEqual(calls,[],'native controls keep their own keyboard behavior');
  press('ArrowRight',stage);
  press(' ',stage);
  assert.deepEqual(calls.splice(0),['prevented',['seek',17],'prevented','toggle']);

  ctx.display=true;
  ctx.song={id:'tv',duration:100};
  const seek = {op:'seek',id:'tv',value:.5,playback:ctx.loadNo};
  await ctx.receive({...seek,id:'other'});
  await ctx.receive({...seek,playback:ctx.loadNo-1});
  assert.deepEqual(calls,[], 'old seeks are ignored even when delivered after a play event');
  await ctx.receive(seek);
  assert.deepEqual(calls.splice(0),[['seek',50]]);
  for (const paused of [true,false]) {
    ctx.audio.paused=paused;
    await ctx.receive({op:'play',id:'tv'});
    assert.deepEqual(calls,[]);
  }
  await ctx.receive({op:'play',id:'different'});
  assert.deepEqual(calls.splice(0),[['play','different']]);
  const repeat = ctx.receive({op:'skip',id:'tv',playback:ctx.loadNo});
  resolveNext({id:'tv'});
  await repeat;
  assert.deepEqual(calls,[['choose','tv'],'poll']);
  const remote = {value:0}, sent = [];
  const data = {tv:{id:'a', playback:1, time:0}};
  vm.runInNewContext(part('const remoteSeek =', 'let song = null'), {
    data, byId:{a:{duration:100},b:{duration:200}}, $:()=>remote,
    guard:fn=>fn, slider:(el,v)=>{el.value=v;},
    command:(op,id,value,extra)=>sent.push([op,id,value,extra.playback]),
  });
  for (const id of ['a','b']) {
    remote.onpointerdown();
    data.tv={id,playback:data.tv.playback+1,time:2};
    remote.value=740;
    remote.oninput({target:remote});
    await remote.onchange({target:remote});
    assert.equal(remote.value,id==='a'?20:10);
    assert.deepEqual(sent,[], 'a gesture belongs to the playback at pointer down');
  }
  remote.value=300;
  remote.oninput({target:remote});
  await remote.onchange({target:remote});
  assert.deepEqual(sent,[['seek','b',.3,3]]);
  console.log('Stop during Next, keyboard focus, TV return, repeat and remote seek ownership OK');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
