'use strict';
// Exercise the desktop library independent of search providers and real media.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor() {
    this.dataset = {};
    this.children = [];
    this.events = {};
  }
  addEventListener(event, callback) { this.events[event] = callback; }
  querySelector() { return new Element(); }
  querySelectorAll() { return []; }
  insertAdjacentHTML(position, html) { this[position] = html; }
  setAttribute(name, value) { this[name] = value; }
  append() {}
  before() {}
  focus() {}
  insertBefore() {}
}
const storage = new Map();
const track = {id:'old', artist:'А', title:'Б', duration:120};
function desktop() {
  const elements = {};
  const $ = id => elements[id] ||= new Element();
  $('searchTitle').firstChild = {nodeValue:'Что споём'};
  $('searchTitle').lastElementChild = {textContent:'?'};
  for (const [id,label] of Object.entries({network:'Подключить устройство',display:'Использовать как экран караоке',upload:'Выбрать файл'}))
    $(id).textContent=label;
  for (const id of ['queue','library']) $(id).parentElement = new Element();
  const dark = new Element(), nativeThemes = [];
  const context = {
    $, window:{scrollTo() {},NaBisWindowTheme:value=>nativeThemes.push(value)},
    document:{body:new Element(),documentElement:new Element()}, matchMedia:q=>q.includes('color-scheme')?dark:new Element(),
    main:$('main'), audio:$('sound'), live:false, icons:{}, icon:k=>`<svg>${k}</svg>`, byId:{},
    data:{tracks:[],queue:[]}, render:()=>context.window.NaBisDesk.sync(),
    round:()=>'', empty:()=>'', time:String, name:s=>s.title, esc:String,
    pref:{get:(k,d)=>storage.get(k) ?? d, set:(k,v)=>storage.set(k,v)},
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/i18n.js'),'utf8'), context);
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/motion/desk.js'),'utf8'), context);
  return {
    api:context.window.NaBisDesk,
    imageEvent:(type,target)=>context.document.body.events[type]({target}),
    element:$,
    theme:value=>$('themePicker').onclick({target:{closest:()=>({value})}}),
    system:matches=>{ dark.matches = matches; dark.events.change(); },
    palette:()=>{
      const theme=context.document.body.dataset.theme;
      assert.equal(context.document.documentElement['data-theme'],theme);
      assert.equal(nativeThemes.at(-1),theme);
      return theme;
    },
    layout:()=>context.document.body.dataset.layout,
    view:view=>$('deskNav').events.click({target:{closest:()=>({dataset:{view}})}}),
    heart:item=>context.main.events.click({target:{closest:()=>({
      hasAttribute:()=>false, dataset:{track:JSON.stringify(item)},
    })}}),
    play:item=>{context.song=item;context.audio.events.playing();},
    queries:()=>$('historyTabs').onclick({target:{dataset:{tab:'queries'}}}),
  };
}

const desk = desktop();
assert.equal(desk.layout(),'gallery');
assert.match(desk.element('query').afterend,/class="queryHints replacement" aria-hidden="true"/);
// The toolbar shows just icons on compact windows. Keep the names in
// tooltips and in the accessibility tree even when the spans are hidden.
for (const label of ['Поиск','История','Избранное','Очередь','Настройки']) {
  const nav = desk.element('controls').beforebegin;
  assert(nav.includes(`title="${label}" aria-label="${label}"`));
}
for (const id of ['display','network','upload']) {
  const button = desk.element(id);
  assert(button.title && button.title === button['aria-label']);
}
assert.doesNotMatch(desk.api.libraryRows([track]), /<table/);
const artwork = {...track, cover:'a'.repeat(20)};
assert.match(desk.api.libraryRows([artwork]), /src="\/covers\/a{20}"/);
assert.match(desk.api.tiles({...track, cover:'b'.repeat(32)}), /src="\/covers\/b{32}"/);
assert.doesNotMatch(desk.api.tiles(track), /<img/);
assert.doesNotMatch(desk.api.tiles({...track,cover:'https:\/\/example.org\/image'}), /<img/);
assert.equal(desk.api.image({cover:'a'.repeat(20)+'" onclick="x'}), '');
{
  const tile=desk.api.tiles(artwork);
  const fallback=desk.api.tiles(track).match(/class="artwork (art\d)"/)[1];
  assert.match(tile,/class="artwork" aria-hidden="true"><img/);
  assert(tile.includes('data-fallback="'+fallback+'"'));
  for (const kind of [fallback,'play','disk','music','record']) {
    const classes=new Set(['albumCover']);
    classes.contains=k=>classes.has(k);
    const parent={classList:new Set()};
    const img={classList:classes,parentElement:parent,dataset:{fallback:kind},remove(){this.parentElement=null;}};
    desk.imageEvent('load',img);
    assert(classes.has('loaded'));
    assert.equal(parent.classList.size,0);
    desk.imageEvent('error',img);
    assert.equal(img.parentElement,null);
    if (kind===fallback) assert(parent.classList.has(kind));
    else if (kind==='record') assert.equal(parent.textContent,'на бис');
    else assert.equal(parent.innerHTML,'<svg>'+kind+'</svg>');
  }
}
desk.api.setPresentation('table');
assert.match(desk.api.libraryRows([track]), /<table/);
const table = desk.api.libraryRows([track]);
const durationHeading = /<th scope="col" class="length replacement" [^>]*aria-label="Длительность"/;
assert.match(table, durationHeading);
assert.match(table, /<strong title="Б">Б<\/strong>/);
assert.match(table, /<td class="artist" title="А"><span class="artistColumn">А<\/span>/);
assert.match(table, /<span class="artistBelow" aria-hidden="true" data-copy="А"><\/span>/);
assert.equal(table.split('>А<').length - 1, 1, 'one accessible artist per song');
assert.match(desk.api.libraryRows([artwork]), /src="\/covers\/a{20}"/);
assert.equal(desk.palette(),'light');
desk.system(true);
assert.equal(desk.palette(),'dark');
desk.theme('light');
desk.system(false);
desk.system(true);
assert.equal(desk.palette(),'light');
desk.theme('system');
assert.equal(desk.palette(),'dark');
desk.theme('dark');
desk.heart(track);
desk.api.searched('Сцена');
desk.api.searched('сцена');
desk.play(track);
desk.play(track); // Buffering or resuming the same playback.
assert.equal(storage.get('played').length,1);
assert.equal(storage.get('queries').length,1);
assert.equal(storage.get('presentation'),'table');

const again = desktop();
assert.equal(again.palette(),'dark');
again.theme('system');
assert.equal(again.palette(),'light');
again.view('favorites');
assert.match(again.api.libraryRows([]), /<table/);
assert.match(again.api.libraryRows([]), durationHeading);
assert.match(again.api.libraryRows([]),/data-again="А — Б"/);
const copy = {...track, id:'new'};
assert.match(again.api.libraryRows([copy]),/data-act="play" data-id="new"/);
assert.match(again.api.favoriteButton(copy),/aria-pressed="true"/);
again.heart(copy);
assert.equal(again.api.libraryRows([copy]),'');
again.view('history');
assert.match(again.api.libraryRows([]), durationHeading);
assert.match(again.api.libraryRows([]),/data-again="А — Б"/);
const restorePlayed=again.api.rememberView();
again.queries();
assert.doesNotMatch(again.api.libraryRows([]), /<table/);
assert.match(again.api.libraryRows([]),/data-again="сцена"/);
const restoreQueries=again.api.rememberView();
restorePlayed();
assert.match(again.api.libraryRows([]), durationHeading);
again.view('mine');
restoreQueries();
assert.equal(again.api.view,'history');
assert.match(again.api.libraryRows([]),/data-again="сцена"/);
console.log('Desktop views, recent searches, favorites and missing recordings OK');
// A revisit and a fresh launch share the cycle. In-place updates keep the title.
{
  const markup=fs.readFileSync(require.resolve('../web/index.html'),'utf8');
  assert.match(markup, /<h1 id="searchTitle">[^<]+<span>\?<\/span><\/h1>/);
  storage.set('seenTitles.ru',['old title',null]);
  let page=desktop(), previous;
  const title=()=>{
    const h=page.element('searchTitle');
    assert.match(h.lastElementChild.textContent,/^[!?]$/);
    return h.firstChild.nodeValue+h.lastElementChild.textContent;
  };
  for (let cycle=0;cycle<3;cycle++) {
    const values=new Set();
    for (let i=0;i<12;i++) {
      if (i===6) page=desktop();
      else if (i || cycle) {
        page.view('history');
        page.view('search');
      }
      const value=title();
      assert.match(value,/[а-яё]/i);
      assert.notEqual(value,previous);
      values.add(value);
      previous=value;
      page.element('query').value='пес';
      page.api.sync();
      page.view('search');
      assert.equal(title(),value);
      assert.equal(page.element('query').value,'пес');
    }
    assert.equal(values.size,12);
  }
  console.log('Search titles, complete cycles, navigation and relaunch OK');
}
// Exercise the real resize observer with a deterministic animation clock.
function layoutHarness(sidebar=false) {
  const elements = {};
  const $ = id => elements[id] ||= new Element();
  const header = $('header'), main = $('main'), body = $('body');
  const hints = $('query').parentElement = new Element();
  for (const el of [header, main, body, hints]) {
    const styles = new Map();
    el.style = {
      getPropertyValue:k=>styles.get(k),
      setProperty:(k,v)=>styles.set(k,v),
    };
  }
  $('controls').closest = () => header;
  let callback, now = 0, frames = [];
  const animations = [];
  const icons = Array.from({length:5}, () => ({
    getClientRects:()=>[{}],
    animate(frames, options) {
      const job = {frames, options, cancel(){this.cancelled=true;}};
      animations.push(job);
      return job;
    },
  }));
  const ctx = {
    $, main, sidebar, window:new Element(), innerWidth:0,
    document:{body,querySelectorAll:s=>s.includes('#deskNav button > svg') ? icons : []},
    reduced:Object.assign(new Element(), {matches:false}), presentation:'table',
    performance:{now:()=>now}, requestAnimationFrame:fn=>frames.push(fn),
    ResizeObserver:class {constructor(fn){callback=fn;} observe(){}},
  };
  const src = fs.readFileSync(require.resolve('../web/motion/desk.js'),'utf8');
  vm.runInNewContext(src.slice(src.indexOf('  function progress('),src.indexOf('  function palette(')),ctx);
  return {
    ctx,header,body,main,hints,animations,
    size(w,h,available=w) {
      ctx.innerWidth=w;
      ctx.innerHeight=h;
      callback([header,body,main].map(target=>({target,contentRect:{
        width:target===main?available*.92:available, height:h,
      }})));
    },
    advance(ms) {
      now+=ms;
      const batch = frames;
      frames=[];
      batch.forEach(fn=>fn(now));
    },
    pending:()=>frames.length,
  };
}
const v=layoutHarness(), prop=(el,key)=>Number(el.style.getPropertyValue('--'+key));
// A horizontal resize must preserve fractional icon positions on the way
// out and back, including when the window moves between display scales.
{
  const {ctx}=layoutHarness();
  let left, top, dx=0, dy=0, writes=0;
  const el={
    getBoundingClientRect:()=>({x:left+dx,y:top+dy,width:20,height:20}),
    style:{set translate(value) {
      [dx,dy]=value.split(' ').map(parseFloat);
      writes++;
    }},
  };
  const hidden={getBoundingClientRect:()=>({width:0,height:0})};
  for (const scale of [2,1,2]) {
    for (let i=0;i<=256;i++) {
      left=164+Math.abs(128-i)/64;
      top=347.625;
      ctx.alignGraphics([el,hidden],scale);
      assert.equal(Math.round(left*scale)/scale+dx,left);
      assert.equal(Math.round(top*scale)/scale+dy,top);
      const count=writes;
      ctx.alignGraphics([el],scale);
      assert.equal(writes,count,'no repeated translation for an unchanged layout');
    }
  }
}
// The whole brand must get one correction, including the text. A second
// translation on the mark would move it relative to the wordmark.
{
  const {ctx}=layoutHarness();
  const selectors=[];
  const brand = {style:{}, isConnected:true, classList:{contains:s=>s==='brand'},
    getBoundingClientRect:()=>({x:31.203125,y:53.625,width:103.5,height:32})};
  ctx.document.body.nodeType=1;
  ctx.document.body.isConnected=true;
  ctx.document.body.matches=()=>false;
  ctx.document.body.querySelectorAll=selector=>{
    selectors.push(...selector.split(','));
    return selectors.includes('header .brand') ? [brand] : [];
  };
  ctx.window.devicePixelRatio=2;
  ctx.MutationObserver=class {observe(){}};
  ctx.IntersectionObserver=class {
    constructor(fn){this.callback=fn;}
    observe(target){this.callback([{target,isIntersecting:true}]);}
  };
  const paint = ctx.macGraphics();
  assert.equal(brand.style.translate,'0.203125px 0.125px');
  assert.equal(brand.style.left,'-0.203125px');
  assert.equal(brand.style.top,'-0.125px');
  for (const scale of [1,2]) {
    ctx.window.devicePixelRatio=scale;
    for (const step of [0,1,2,6,9,13,16,19,21,26,38,21,5,0]) {
      const x=31+step/64, y=53.625;
      const position=()=> {
        const [dx,dy] = brand.style.translate.split(' ').map(parseFloat);
        return {x:x+parseFloat(brand.style.left)+dx,y:y+parseFloat(brand.style.top)+dy,width:103.5,height:32};
      };
      brand.getBoundingClientRect=position;
      paint(); paint();
      assert.equal(position().x,x);
      assert.equal(position().y,y);
      assert.equal(x+parseFloat(brand.style.left),Math.round(x*scale)/scale);
      assert.equal(y+parseFloat(brand.style.top),Math.round(y*scale)/scale);
    }
  }
  assert(!selectors.includes('header .brand img') && !selectors.includes('header .brandMark'));
}
v.size(680,540);
assert.equal(v.pending(),0,'initial layout is immediate');
assert.equal(prop(v.main,'column-focus'),0);
assert.equal(prop(v.main,'below-focus'),1);
v.ctx.revealDesk();
assert.equal(v.animations.length,5);
const [first,second] = v.animations;
assert.equal(first.frames[0].opacity,0);
assert.match(first.frames[0].filter,/blur/);
assert.match(first.frames[1].transform,/scale\(1\.0/);
assert.equal(first.frames.at(-1).transform,'none');
assert(second.options.delay>first.options.delay);
v.animations.forEach(job=>job.onfinish());
// A change of column count should scale the artwork alone.
{
  const {ctx}=layoutHarness(), moved=[], zoomed=[];
  ctx.presentation='grid';
  const cancelled=[];
  const animation=(frames,log)=>{ log.push(frames[0].transform); return {cancel(){cancelled.push(this);}}; };
  const art=[0,1].map(()=>({animate:frames=>animation(frames,zoomed)}));
  const card=i=>({
    classList:{contains:()=>true},offsetTop:0,offsetLeft:i*210,offsetWidth:200,offsetHeight:250,
    animate:frames=>animation(frames,moved),
    querySelector:()=>art[i],
  });
  const children=[card(0),card(1)];
  // Group headings and filtered songs can both precede the first visible cover.
  const heading={classList:{contains:()=>false}}, filtered={...card(0),hidden:true};
  const grid={clientWidth:630,clientHeight:400,scrollTop:0,firstElementChild:heading,
    children:[heading,filtered,...children],
    querySelector(selector) {
      assert.equal(selector,'.track:not([hidden])');
      return this.children.find(el=>!el.hidden&&el.classList.contains('track'));
    }};
  ctx.getComputedStyle=()=>({gridTemplateColumns:grid.columns});
  const resize=ctx.observeCovers(grid);
  grid.columns='200px 200px 200px';
  resize();
  grid.columns='240px 240px';
  children[0].offsetWidth=240;
  children[1].offsetLeft=250;
  resize();
  assert.equal(moved.length,1);
  assert.equal(moved[0],'translateX(-6px)');
  assert.deepEqual(zoomed,['scale(0.955)','scale(0.955)']);
  grid.columns='190px 190px 190px';
  children[0].offsetWidth=190;
  children[1].offsetLeft=200;
  resize();
  assert.equal(cancelled.length,3,'discard old positions and scales on a rapid reversal');
  assert.equal(moved.length,1,'no slide towards the right edge when adding columns');
  assert.deepEqual(zoomed.slice(-2),['scale(1.045)','scale(1.045)']);
}
const groups = [[v.header,'labels'],[v.header,'devices'],
  [v.main,'date'],[v.main,'duration'],[v.body,'headline']];
const buttons = new Set(['labels','devices']);
const values = () => groups.flatMap(([el,k]) => [prop(el,k),prop(el,k+'-focus')])
  .concat(['below-focus','column-focus','rise'].map(k=>prop(v.main,k)));
v.size(1400,755);
v.advance(110);
for (const [el,k] of groups) {
  assert(prop(el,k)>0 && prop(el,k)<1,k);
  assert.equal(prop(el,k+'-focus')>0,buttons.has(k) || k==='duration',k);
}
for (const k of ['below','column']) {
  assert(prop(v.main,k+'-focus')>0 && prop(v.main,k+'-focus')<1);
  const radius=3.2*(1-prop(v.main,k+'-focus'));
  assert.equal(v.main.style.getPropertyValue('--'+k+'-filter'),`blur(${radius}px)`);
}
const beforeReverse=values();
v.size(1290,660);
assert.deepEqual(values(),beforeReverse,'no jump when reversing near a threshold');
v.size(1045,655);
assert.equal(prop(v.header,'labels'),beforeReverse[0]);
assert.equal(prop(v.header,'devices-focus'),beforeReverse[3]);
assert(prop(v.header,'devices')<beforeReverse[2],'make room if a drag crosses two thresholds');
v.size(680,540);
v.advance(50);
assert(prop(v.main,'below-focus')>beforeReverse.at(-3));
v.advance(1000);
assert.equal(v.pending(),0);
for (const wide of [true,false]) {
  // Cross a single edge at normal speed to test the exact prototype timings.
  const test = layoutHarness();
  test.size(wide?1045:1080,wide?650:680);
  test.size(wide?1080:1045,wide?680:650);
  let prev=Number(!wide), lastDelta=1;
  for(let ms=10;ms<=630;ms+=10) {
    test.advance(10);
    const width=prop(test.header,'labels'), alpha=prop(test.header,'labels-focus');
    if(ms<=360) assert(width>0 && width<1);
    else assert.equal(width,Number(wide));
    if(ms<=(wide?310:430)) assert(alpha>0 && alpha<1);
    else assert.equal(alpha,Number(wide));
    if(wide && ms===320) assert(alpha===1 && width<1,'caption is sharp before the button stops');
    if(ms===110) assert(Math.abs(width-(wide ? .73582 : .26418))<.0001,'preserve button easing');
    const delta=wide?width-prev:prev-width;
    assert(delta>=0);
    if(delta>0) {
      assert(delta<=lastDelta+0.0001,'ease out without overshoot');
      lastDelta=delta;
    }
    prev=width;
  }
  assert.equal(prev,Number(wide));
  assert.equal(prop(test.header,'labels-focus'),Number(wide));
}
for (const wide of [true,false,true]) {
  v.size(wide?1400:680,wide?755:540);
  let overlap=0;
  for(let ms=10;ms<=640;ms+=10) {
    v.advance(10);
    for(const [el,k] of groups) {
      const width=prop(el,k),alpha=prop(el,k+'-focus');
      assert(width>=0 && width<=1 && alpha>=0 && alpha<=1);
      if(buttons.has(k)) {
        const t=Math.min(1,ms*60/(wide?19000:26000));
        const fade=t*t*(3-2*t);
        assert(Math.abs(alpha-(wide?fade:1-fade))<1e-8,'same text timing as preview');
      } else if(k==='duration') {
        assert(width>=alpha-1e-8,'the clock column leaves room for its label');
      } else if(alpha>0) assert.equal(width,1,k+' heading keeps its full width until faded');
    }
    const column=prop(v.main,'column-focus'),below=prop(v.main,'below-focus');
    if(column>0) assert.equal(prop(v.main,'artist-room'),1,'reserve space for the artist');
    if(column>0 && below>0) overlap++;
    assert(column+below>.7,'artist stays readable throughout');
  }
  assert.equal(overlap,30,'artist fades overlap for 300 ms');
  for(const [el,k] of groups) {
    assert.equal(prop(el,k),Number(wide));
    assert.equal(prop(el,k+'-focus'),Number(wide));
  }
  assert.equal(prop(v.main,'column-focus'),Number(wide));
  assert.equal(prop(v.main,'below-focus'),Number(!wide));
  assert.equal(prop(v.main,'rise'),Number(wide));
  for (const k of ['column','below']) assert.equal(v.main.style.getPropertyValue('--'+k+'-filter'),'none');
  assert.equal(v.pending(),0,'transitions stop without another resize');
}
// The replacement layers have one shared 22-frame curve. Reversing
// halfway must retrace that curve, also on a 120 Hz display.
for (const [layer,key,small,large] of [['main','duration-focus',860,925],['hints','hint-focus',625,680]]) {
  for (const wide of [true,false]) {
    const test=layoutHarness(), read=()=>prop(test[layer],key);
    const from=wide?small:large, to=wide?large:small;
    test.size(from,720);
    assert.equal(read(),Number(!wide));
    test.size(to,720);
    const samples=[read()];
    for(let i=1;i<=44;i++) {
      test.advance(1000/120);
      const t=i/44, amount=t*t*(3-2*t);
      assert(Math.abs(read()-(wide?amount:1-amount))<1e-8,key+' follows preview from the first frame');
      samples.push(read());
    }
    test.advance(10);
    test.size(from,720);
    test.advance(1000*11/60);
    assert(Math.abs(read()-.5)<1e-8);
    test.size(to,720);
    assert(Math.abs(read()-.5)<1e-8);
    for (const value of samples.slice(23)) {
      test.advance(1000/120);
      assert(Math.abs(read()-value)<1e-8,key+' reverses in place');
    }
    test.ctx.reduced.matches=true;
    test.size(from,720);
    assert.equal(read(),Number(!wide));
    test.ctx.reduced.matches=false;
    test.ctx.document.hidden=true;
    test.size(to,720);
    assert.equal(read(),Number(wide));
  }
}
v.size(1308,660);
assert.equal(v.pending(),0,'a few pixels around an edge do not toggle the mode');
v.size(1046,655);
v.advance(95);
const midFade=values();
v.size(1400,755);
assert.deepEqual(values(),midFade,'reverse a fading caption in place');
v.advance(130);
assert.equal(prop(v.header,'labels-focus'),1);
assert.equal(v.animations.length,5,'resizing does not bounce icons again');
// The dock can shrink the available header without a window resize.
const dock=layoutHarness();
dock.size(1400,800);
dock.size(1400,800,854);
assert.equal(prop(dock.header,'devices'),0,'make room for the dock before paint');
assert(prop(dock.header,'labels')<1);
dock.advance(700);
assert.equal(prop(dock.header,'labels'),0);
assert.equal(prop(dock.header,'devices-focus'),0);
dock.size(1400,800);
dock.advance(700);
assert.equal(prop(dock.header,'labels'),1);
assert.equal(prop(dock.header,'devices'),1);
// The same grid remains in place when karaoke opens. Only the space for
// the library/queue changes, even when the drawer is narrower than 400px.
{
  const preview=layoutHarness(true);
  const folded=()=>['labels','devices'].map(k=>prop(preview.header,k));
  preview.size(1470,830);
  assert.deepEqual(folded(),[1,1]);
  preview.size(1180,755);
  preview.advance(700);
  assert.deepEqual(folded(),[1,0]);
  preview.size(680,540);
  assert.deepEqual(folded(),[0,0],'reserve space for both icon groups immediately');
  preview.advance(700);
  preview.size(1180,755);
  preview.advance(110);
  assert(folded()[0]>0 && folded()[0]<1,'labels animate on their way back');
  preview.size(680,540);
  preview.advance(700);
  assert.deepEqual(folded(),[0,0]);
  preview.size(1470,830);
  preview.advance(700);
  assert.deepEqual(folded(),[1,1]);
  assert.equal(preview.pending(),0);
}
const fast=layoutHarness();
fast.size(1400,760);
let lastWidths=[1,1];
for(let w=1399;w>=680;w--) {
  fast.size(w,620);
  fast.advance(1);
  const widths=['labels','devices'].map(k=>prop(fast.header,k));
  assert(widths.every((x,i)=>x<=lastWidths[i]),'do not push neighbours back while shrinking');
  // Navigation and device captions take 343 and 150 px in Manrope.
  const capacity=.92*w-558-Math.min(w-680,620)*.094;
  assert(widths[0]*343+widths[1]*150 <= capacity,'keep the header in bounds');
  lastWidths=widths;
}
fast.advance(1000);
assert.equal(fast.pending(),0);
v.ctx.reduced.matches=true;
v.ctx.reduced.events.change();
v.advance(10);
v.ctx.revealDesk();
for(let w=680;w<=1400;w++){
  v.size(w,620);
  assert.equal(prop(v.header,'labels'), Number(w>=1070));
  assert.equal(prop(v.main,'column-focus'), Number(w*.92>=910));
  assert.equal(prop(v.main,'below-focus'),1-prop(v.main,'column-focus'));
  assert.equal(prop(v.main,'rise'),prop(v.main,'column-focus'));
}
assert.equal(v.animations.length,5,'no entrance effects with reduced motion');
// Spacing belongs to the layout pass, even before ResizeObserver fires.
const css = fs.readFileSync(require.resolve('../web/motion/desk.css'),'utf8');
const nativeStyles = fs.readFileSync(require.resolve('../web/window.css'),'utf8');
{
  const gutter=Number(nativeStyles.match(/--cover-bleed:(\d+)px/)[1]);
  const peak=first.frames[1].transform;
  const scale=Number(peak.match(/scale\(([\d.]+)\)/)[1]);
  const rise=Math.abs(Number(peak.match(/translateY\(([-\d.]+)px\)/)[1]));
  // Two 188px tracks and a gap would already fit a 400px viewport.
  assert(gutter >= 400*(scale-1)/2+rise,'the scrollport contains the spring at its peak');
  assert.match(nativeStyles,/#library:has\(\.coverPlay\)\s*\{[^}]*margin:calc\(-1 \* var\(--cover-bleed\)\)[^}]*padding:var\(--cover-bleed\)/);
}
assert.match(nativeStyles,/#browse h1\s*\{[^}]*font-size:clamp\([^,]+,[\d.]+dvh,/,'heading height stays stable on horizontal resize');
assert.match(css,/--py:calc\(8px \+ 2 \* var\(--room\)\)/,'row height follows available height');
assert.match(css,/\.replacement > :first-child\s*\{--clarity:var\(--focus\)/);
assert.match(css,/\.replacement > :last-child\s*\{--clarity:calc\(1 - var\(--focus\)\)/);
assert.match(css,/th\.length\s*\{--focus:var\(--duration-focus\)/);
assert.match(css,/#query:not\(:placeholder-shown\) \+ \.queryHints\s*\{display:none/);
const captionStyles=css.slice(css.indexOf('.captionSlot {'),css.indexOf('#deskNav button svg'));
assert.match(captionStyles,/\.captionText\s*\{[^}]*width:max-content[^}]*isolation:isolate/);
assert.match(captionStyles,/mix-blend-mode:plus-lighter/);
assert.match(captionStyles,/filter:blur\(3\.2px\)/);
assert.match(captionStyles,/filter:blur\(1px\)/);
assert.match(captionStyles,/\.captionMask\s*\{[^}]*overflow:clip[^}]*mask-image:linear-gradient/);
assert.doesNotMatch(captionStyles,/\b(?:transform|scale|font-size)\s*:/,'fixed-size lettering');
for (const part of ['index.html','main.js','search.js','motion/desk.js','motion/desk.css','style.css']) {
  const src=fs.readFileSync(require.resolve('../web/'+part),'utf8');
  assert.doesNotMatch(src,/\bsites\b|siteLinks|siteChoice|siteResults|openSites|другие сайты|на других сайтах/i);
}
for(const [name,unit] of [['room','dvh'],['spacing','cqi'],['space','cqi']]){
  assert(css.includes(`--${name}:clamp(0px,(100${unit} - `));
  for (const el of [v.header,v.main,v.body]) assert(!el.style.getPropertyValue('--'+name));
}
assert.equal(v.pending(),0,'honour reduced motion');
console.log('Responsive layout, spacing, artist focus, spring, interruption and reduced motion OK');
