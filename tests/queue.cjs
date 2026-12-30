'use strict';
// Exercise the queue renderer, click dispatcher and captured pointer events
// with a four-row viewport. Advance animation frames independently of input.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=file=>fs.readFileSync(require.resolve('../web/'+file+'.js'),'utf8');
const main=source('main'), library=source('motion/library');
const part=(src,start,end)=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)));

function page(order,sidebar=true) {
  const events={}, calls=[], frames=new Set();
  const listen=(type,fn)=>{events[type]=fn;};
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  let scroll=0, now=0;
  const queue={
    addEventListener:listen, setPointerCapture(){}, insertAdjacentHTML(){},
    getBoundingClientRect:()=>({left:0,width:300,top:0,bottom:160}),
    get scrollTop(){return scroll;},
    set scrollTop(value){scroll=clamp(value,0,this.children.length*40-160);},
    querySelectorAll(){return this.children;},
    contains(button){return this.children.some(row=>row.buttons.includes(button));},
    set innerHTML(html){
      this.children=html.split('<div class="row').slice(1).map((text,index)=>{
        const row={
          dataset:{index}, closest:selector=>selector==='.queueItem'?row:null,
          classList:{add(){},remove(){}},
          buttons:Array.from(text.matchAll(/data-act="(\w+)" data-id="(\w+)" data-i="(\d+)"/g),
            ([,act,id,i])=>({dataset:{act,id,i}})),
        };
        return row;
      });
    },
  };
  const ctx=vm.createContext({
    window:{addEventListener:listen},
    document:{elementFromPoint:(x,y)=>queue.children[Math.floor((scroll+y)/40)]},
    data:{jobs:[]}, $:()=>queue, desk:{tiles:()=>''},guard:fn=>fn,click(){},clamp,
    empty:()=>'',tr:String,icon:String,name:t=>t.id,backingLabel:()=>'',
    requestAnimationFrame(fn){frames.add(fn);return fn;},
    cancelAnimationFrame(fn){frames.delete(fn);},
    control(op,id,value,{index,to,order}){calls.push([op,id,index,to,[...order]]);},
  });
  vm.runInContext(
    part(main,'function round(', 'const temporaryShifts')+
    part(main,'function setIf(', 'function addDiagnostic(')+
    part(main,'function renderQueue(', 'const command =')+
    part(main,'async function handleTrackAction(', "click('guestTV'")+
    (sidebar ? part(library,"const queue=$('queue')",'function sync()')+
    'window.NaBisLibrary={queueRows,move};' : ''),ctx);
  function render(ids) {
    ctx.data.queue=ids.slice();
    ctx.byId=Object.fromEntries(ids.map(id=>[id,{id}]));
    ctx.renderQueue();
  }
  render(order);
  return {
    queue,render,calls,frames,
    button:(index,act)=>queue.children[index].buttons.find(b=>b.dataset.act===act),
    click:button=>ctx.handleTrackAction({target:{closest:()=>button}}),
    pointer:(type,y=60)=>events[type]({clientY:y,isPrimary:true,button:0,pointerId:1,
      target:queue.children[Math.floor((scroll+y)/40)]}),
    tick(n){
      for (let i=0;i<n;i++) {
        now+=16;
        for(const fn of [...frames]) {frames.delete(fn);fn(now);}
      }
    },
  };
}

async function test(){
  const old=['a','b','c','b'], updated=old.slice(1);
  const p=page(old);
  const arrow=p.button(1,'front');
  p.pointer('pointerdown');
  p.render(updated);
  assert.equal(p.button(1,'front'),arrow);
  assert.deepEqual(p.queue._order,old);
  await p.click(arrow);
  assert.deepEqual(p.calls.splice(0),[['move','b',1,0,old]],'a keyboard action during drag still names the visible B');
  await p.pointer('pointerup');
  assert.deepEqual(p.queue._order,updated,'release applies a deferred poll without waiting for another');
  await p.click(arrow);
  assert.deepEqual(p.calls,[],'a detached button cannot bring its former neighbour to the front');
  await p.click(p.button(2,'front'));
  await p.click(p.button(2,'remove'));
  assert.deepEqual(p.calls,[['move','b',2,0,updated],['remove','b',2,undefined,updated]]);
  const guest=page(old,false);
  await guest.click(guest.button(3,'remove'));
  assert.deepEqual(guest.calls,[['remove','b',3,undefined,old]]);

  const ids=Array.from({length:24},(_,i)=>'song'+i);
  const {pointer,tick,queue,calls,frames}=page(ids);
  pointer('pointerdown');
  pointer('pointermove',159);
  tick(12);
  assert(queue.scrollTop>80,'scroll down without any further pointer events');
  const to=Math.floor((159+queue.scrollTop)/40);
  await pointer('pointerup',159);
  assert.deepEqual(calls,[['move','song1',1,to,ids]]);
  assert.equal(frames.size,0);
  pointer('pointerdown');
  pointer('pointermove',1);
  tick(20);
  assert.equal(queue.scrollTop,0);
  assert.equal(frames.size,0,'stop at the top even if the pointer stays there');
  pointer('pointermove',159);
  tick(3);
  pointer('pointermove',80);
  assert.equal(frames.size,0,'returning to the centre stops scrolling');
  pointer('pointercancel');
  for (const end of ['pointercancel','lostpointercapture','blur']) {
    pointer('pointerdown');
    pointer('pointermove',159);
    tick(3);
    assert.equal(frames.size,1);
    pointer(end);
    assert.equal(frames.size,0);
  }
  assert.equal(calls.length,1,'cancellation never commits a move');
  console.log('Queue snapshots, repeats, stationary edge scrolling and drag cancellation OK');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
