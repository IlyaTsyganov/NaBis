'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../web/main.js'), 'utf8');
const library = require('node:fs').readFileSync(require.resolve('../web/motion/library.js'), 'utf8');
const part = (start,end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));

// Use the real click handlers, including the screen lease, across replaced
// dialogs. No browser, local adapter, user library or audio device needed.
async function pairing() {
  const modal = new Map(), fixed = new Map(), commands = [], actions = [];
  let html, text, failure, shared=false, defer, paused=true, stopped=0;
  const $ = id=>modal.get(id)||fixed.get(id);
  const add = (id, nodes=fixed)=>{
    const node={id,isConnected:true,remove(){node.isConnected=false;nodes.delete(id);}};
    nodes.set(id,node);
    return node;
  };
  const hide = ()=>{for(const element of modal.values())element.remove();};
  add('display').click=()=>$('display').onclick();
  add('endTV').insertAdjacentHTML=(_pos,value)=>{assert.match(value,/showPairing/);add('showPairing');};
  const ctx = {
    $, tr:String, esc:String, icon:k=>'['+k+']', i18n:{format:(fmt,arg)=>fmt.replace('{0}',arg)},
    display:false, guest:false, flags:{host:true}, data:{network:false,tv:null}, live:true,
    client:'first', newClient:()=> 'another', loadNo:13, song:{id:'local'},
    audio:{get paused(){return paused;},currentTime:7.25,play(){paused=false;}},
    stopSong(){stopped++;ctx.song=null;}, enterPlayer(){},
    window:{NaBisLibrary:{}},click(id,fn){$(id).onclick=fn;},
    dismiss:hide,modal(title,body) {
      hide(); text=title;html=body;
      for (const [,id] of body.matchAll(/ id="([^"]+)"/g)) add(id,modal);
    },
    async api(route,{action}) {
      assert.equal(route,'network');actions.push(action);
      if (defer) await new Promise(resolve=>{defer=resolve;});
      if(failure) throw Error(failure);
      if(action==='start') shared=true;
      if(action==='stop') shared=false;
      return shared ? {available:true,url:'http://192.0.2.14:8766',pin:'012345'} : {available:true};
    },
    async command(op){commands.push(op);return {screen:'first'};},
    async pollLoop(){ctx.data.tv=ctx.display ? {screen:'first'} : null;},
    notify(){},
  };
  vm.runInNewContext([
    part('let pollSession =','async function poll('),
    part('async function copyAddress(', "click('network',"),
    part("click('display',", 'async function receive('),
    library.slice(library.indexOf('function devices()'),library.indexOf('function fileForm('))
  ].join('\n'),ctx);
  ctx.window.NaBisLibrary.devices=ctx.devices;
  ctx.devices();
  assert.match(text,/Где показывать/);
  assert.match(html,/На этом компьютере/);
  assert.match(html,/На другом устройстве/);
  assert.deepEqual(actions,[]);
  await $('manageScreen').onclick();
  assert.match(html,/Включить доступ и открыть караоке/);
  assert.doesNotMatch(html,/copyAddress|lanAddress|\/api\/qr/);
  failure='network unavailable';
  await assert.rejects($('startSharing').onclick(),/network unavailable/);
  assert.equal($('startSharing').disabled,false);
  assert.equal(ctx.display,false);
  assert.equal(stopped,0);
  failure=null;
  await $('startSharing').onclick();
  assert.equal(ctx.display,true);
  assert.deepEqual(commands,['display']);
  assert.match(html,/localPairing/);
  assert.match(html,/\/api\/qr/);
  assert.match(html,/012345/);
  assert.match(html,/lanAddress/);
  hide();
  $('showPairing').onclick();
  assert($('copyAddress'));
  await $('pairBack').onclick();
  assert.equal(ctx.display,false);
  assert.equal(shared,true);
  assert(!$('showPairing'));
  await $('manageNetwork').onclick();
  assert.match(html,/guestPairing/);
  await $('unshare').onclick();
  assert(!shared);
  ctx.devices();
  await $('manageNetwork').onclick();
  assert.doesNotMatch(html,/lanAddress|\/api\/qr/);
  await $('startSharing').onclick();
  assert.equal(ctx.display,false);
  assert.match(html,/guestPairing/);
  await $('pairBack').onclick();
  await $('manageScreen').onclick();
  await $('startSharing').onclick();
  assert.equal(actions.at(-1),'status','reuse access rather than generating a new PIN');
  await $('unshare').onclick();
  assert.equal(ctx.display,false);
  assert.equal(shared,false);
  assert.deepEqual(commands,['display','leave','display'],'unshare already clears the screen lease');
  assert.equal(stopped,0);
  assert.equal(ctx.song.id,'local');
  assert.equal(ctx.loadNo,13);
  assert.equal(ctx.audio.currentTime,7.25);
  assert.equal(paused,true);
  ctx.data.tv={screen:'old'};
  ctx.devices();
  const stale=$('manageScreen');
  ctx.data.tv=null;
  await stale.onclick();
  assert.equal(stale,$('manageScreen'),'old role selection cannot take over a new screen');
  hide();ctx.guest=true;
  ctx.devices();
  assert.equal($('manageNetwork'),undefined);
  assert.equal($('manageScreen'),undefined);
  ctx.guest=false;ctx.devices();
  defer=true;
  const pending=$('manageScreen').onclick();
  hide();defer();
  await pending;
  assert(!modal.size,'a late status reply cannot reopen a closed dialog');
  console.log('Both pairing paths, active playback continuity, guest permissions and stale actions OK');
}

async function test() {
  const url = 'http://192.168.1.2:8766', pin = '012345';
  const ui = {}, calls = [];
  let state = {available:false}, html, clipboard, reset, selected, notice;
  const ctx = {
    $:id=>ui[id], tr:String, esc:String, icon:key=>'['+key+']',
    i18n:{format:(pattern,name)=>pattern.replace('{0}',name)},
    api:async (route,body)=>{calls.push([route,body.action,body.ip]);return state;},
    modal:(_,text)=>{html=text;},
    click:(id,fn)=>{ui[id]={onclick:fn,isConnected:true};},
    navigator:{clipboard:{writeText:async text=>{clipboard=text;}}},
    window:{getSelection:()=>({selectAllChildren:node=>{selected=node;},removeAllRanges:()=>{selected=null;}})},
    document:{}, notify:text=>{notice=text;},
    setTimeout:fn=>{reset=fn;}, clearTimeout(){},
  };
  vm.runInNewContext(source.slice(source.indexOf('async function copyAddress('),
    source.indexOf("click('network',")),ctx);
  await ctx.network();
  assert.doesNotMatch(html,/startSharing|copyAddress/);
  state = {available:true};
  await ctx.network();
  assert.match(html,/startSharing/);
  assert.doesNotMatch(html,/select|lanIp|lanAddress|copyAddress|\/api\/qr/);
  state = {available:true,url,pin};
  await ui.startSharing.onclick();
  assert.deepEqual(calls.at(-1),['network','start',undefined]);
  assert(html.includes(url) && html.includes(pin) && html.includes('/api/qr'));
  ui.lanAddress = {textContent:url,isConnected:true};
  await ui.copyAddress.onclick();
  assert.equal(clipboard,url);
  assert.equal(ui.copyAddress.innerHTML,'[check]');
  reset();
  assert.equal(ui.copyAddress.innerHTML,'[copy]');
  ctx.navigator.clipboard = undefined;
  ctx.document.execCommand = cmd=>cmd==='copy' && selected===ui.lanAddress;
  await ui.copyAddress.onclick();
  assert.equal(selected,null);
  assert.equal(ui.copyAddress.innerHTML,'[check]');
  reset();
  ctx.document.execCommand = ()=>{throw Error('denied');};
  await ui.copyAddress.onclick();
  assert.equal(selected,ui.lanAddress);
  assert.match(notice,/вручную/);
  assert.equal(ui.copyAddress.innerHTML,'[copy]');
  console.log('Automatic access, address without PIN, clipboard fallback and denial OK');
}
Promise.all([test(),pairing()]).catch(error=>{console.error(error);process.exitCode=1;});
