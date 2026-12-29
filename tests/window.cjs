'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
class Element {
  constructor(){this.children=[];this.dataset={};this.events={};this.classList={add(){},toggle(){}};}
  setAttribute(name,value){this[name]=value;}
  addEventListener(name,fn){this.events[name]=fn;}
  append(node){this.children.push(node);}
  prepend(node){this.children.unshift(node);}
  querySelector(){return this.path ||= new Element();}
}
const sent=[], events={};
const bridge={postMessage:s=>sent.push(s),addEventListener:(name,fn)=>events[name]=fn};
const document={body:new Element(),documentElement:new Element(),events:{},
  createElement:()=>new Element(),addEventListener(name,fn){this.events[name]=fn;}};
const win={NaBisNative:true,chrome:{webview:bridge}};
vm.runInNewContext(fs.readFileSync(require.resolve('../web/window.js'),'utf8'),
  {window:win,document,tr:s=>s,i18n:{lang:'ru',onChange(){}}});
const bar=document.body.children[0];
assert.equal(bar.id,'windowBar'); assert.equal(bar.children.length,4);
bar.children[1].events.click(); bar.children[2].events.click(); bar.children[3].events.click();
assert.deepEqual(sent,['window:language:ru','window:state','window:minimize','window:maximize','window:close']);
for (const theme of ['light','dark','system','window:close']) win.NaBisWindowTheme(theme);
assert.deepEqual(sent.slice(5),['window:theme:light','window:theme:dark']);
events.message({data:{type:'window-state',maximized:true}});
assert.equal(bar.children[2].title,'Восстановить окно');
assert(bar.children[2].path.d.includes('M8 5'));
const grip=document.body.children.find(e=>e.className==='windowGrip grip-se');
grip.events.pointerdown({button:0,isPrimary:true,preventDefault(){}});
assert.equal(sent.at(-1),'window:resize:se');
grip.events.pointerdown({button:2,isPrimary:true,preventDefault(){throw Error('secondary button');}});
let prevented=false;
document.events.selectstart({target:{closest:()=>null},preventDefault(){prevented=true;}});
assert(prevented);
document.events.selectstart({target:{closest:()=>({id:'query'})},preventDefault(){throw Error('search selection disabled');}});

const studio=fs.readFileSync(require.resolve('../web/motion/studio.js'),'utf8');
const density=Function('window',studio.slice(studio.indexOf('  function renderDensity('),studio.indexOf('  let renderer'))+';return renderDensity;')({devicePixelRatio:1});
assert.equal(density(1920,1080),1.5);
assert.equal(density(1920,1080,2),2);
assert(density(3840,2160)>=1);
assert(density(3840,2160)**2*3840*2160<=12000001);
console.log('Native caption commands, restore state, sizing grips, search selection and high-resolution budget OK');

// WKWebView owns its real traffic lights and edge hit testing.
{
  const messages=[], listeners={}, classes=new Set();
  const macDoc={...document,body:new Element(),documentElement:new Element(),events:{}};
  macDoc.documentElement.classList={
    add:name=>classes.add(name),
    toggle:(name,on)=>on?classes.add(name):classes.delete(name),
  };
  const macWindow={webkit:{messageHandlers:{nabisWindow:{postMessage:value=>messages.push(value)}}},
    addEventListener:(type,fn)=>listeners[type]=fn};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/window.js'),'utf8'),
    {document:macDoc, window:macWindow,tr:s=>s,i18n:{lang:'ru',onChange(){}}});
  assert.deepEqual(messages,['language:ru','state']);
  const site = macWindow.NaBisMusicSite;
  for (const id of ['http://test', 'A1234567890&v=x', 'A1234567890\n', 'ТEST0000001', ['TEST0000001']])
    assert.throws(() => site.open(id));
  site.signIn(); site.home(); site.open('TEST00000-_'); site.close();
  assert.deepEqual(messages, ['language:ru','state','music:login','music:home','music:track:TEST00000-_','music:close']);
  for (const theme of ['dark','light','system','music:close']) macWindow.NaBisWindowTheme(theme);
  assert.deepEqual(messages.slice(6),['theme:dark','theme:light']);
  assert(classes.has('mac-window') && classes.has('native-window'));
  assert.deepEqual(macDoc.body.children.map(c=>c.id),['windowBar','startupCover']);
  assert.equal(macDoc.body.children[0].children.length,0);
  listeners['nabis-fullscreen']({detail:true});
  assert(classes.has('native-fullscreen'));
  macDoc.fullscreenElement={};
  listeners['nabis-fullscreen']({detail:false});
  assert(classes.has('native-fullscreen'));
  macDoc.fullscreenElement=null;
  macDoc.events.fullscreenchange();
  assert(!classes.has('native-fullscreen'));
  console.log('Mac caption, startup cover, AppKit and document fullscreen OK');
}

// The site is an opt-in on this Mac, independent of the karaoke job options.
{
  const src = fs.readFileSync(require.resolve('../web/main.js'),'utf8');
  const prefs = new Map(), actions = {}, calls = [];
  const selection = {value:'audio'};
  const scope = {tr:s=>s, i18n:{message:s=>s},
    live:true, display:false, song:null, flags:{host:true},
    window:{NaBisMusicSite:{signIn:()=>calls.push('login'), open:id=>calls.push(id), close:()=>calls.push('close')},
      NaBisListen:{open:options=>{assert(!options.direct && !options.embedded);calls.push('audio');}, close:()=>calls.push('stop')}},
    pref:{get:(key,d)=>prefs.get(key)??d, set:(key,value)=>prefs.set(key,value)},
    $:id=>id==='shade'?{hidden:true}:{querySelector:()=>selection},
    check:()=>'', click:(id,handler)=>actions[id]=handler, dismiss:()=>calls.push('dismiss'),
    modal:()=>calls.push('intro'), guard:handler=>handler,
    b:{dataset:{video:'TEST0000001'}}, act:'listen', useLocalRecording:()=>{},
  };
  const offer = src.slice(src.indexOf('function musicMode('),src.indexOf("click('options',"));
  const listen = src.slice(src.indexOf("    if (act === 'listen')"), src.indexOf("    if (act === 'prepare'"));
  vm.runInNewContext(offer + '\nfunction listen(){' + listen + '}', scope);
  scope.flags.host=false;
  scope.offerMusicSite();
  assert.equal(prefs.size,0);
  scope.flags.host=true;
  scope.offerMusicSite(); actions.musicSkip(); scope.offerMusicSite(); scope.listen();
  assert.deepEqual(calls,['intro','dismiss','close','audio']);
  for (const old of ['direct','embed','unknown']) {
    prefs.set('listenMode',old); calls.length=0;
    assert.equal(scope.musicMode(),'audio');
    const html=scope.musicSiteSetting();
    assert(html.includes('value="audio" selected'));
    assert.doesNotMatch(html,/iframe|musicCheck|musicDirect|value="(embed|direct)"/);
    scope.listen(); assert.deepEqual(calls,['close','audio']);
  }
  prefs.clear(); calls.length=0;
  scope.offerMusicSite();
  selection.value='site'; selection.onchange();
  assert.equal(prefs.get('listenMode'),'site');
  actions.musicLogin(); scope.listen();
  assert.deepEqual(calls,['intro','dismiss','login','stop','TEST0000001']);
  assert.equal(prefs.get('listenMode'),'site');
  prefs.clear(); prefs.set('listenOnSite',true); assert.equal(scope.musicMode(),'site');
  prefs.set('listenMode','audio'); calls.length=0;
  scope.listen(); assert.deepEqual(calls,['close','audio']);
  console.log('Mac first launch, retired video modes, website opt-in and audio routing OK');
}
