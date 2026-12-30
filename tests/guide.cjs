'use strict';
// Check actual SVG endpoints and arc directions, without relying on screenshots.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const script=fs.readFileSync(require.resolve('../web/motion/guide.js'),'utf8'), ctx={};
vm.runInNewContext(script.slice(0,script.indexOf('window.NaBisGuide =')),ctx);
const box=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
const bounds=box(4,40,1172,711);
const near=(x,y)=>assert(Math.abs(x-y)<1e-5,'expected '+x+' near '+y);
function unit(x,y){
  const n=Math.hypot(x,y);
  assert(n>0);
  return [x/n,y/n];
}
function check(route) {
  const commands=route.path.split(/ (?=[MLAC])/).map(str=>[str[0],...str.slice(1).split(' ').map(Number)]);
  assert.equal(commands.length,20);
  assert.equal(commands[10][0],'C');
  let previous, direction, distance=0;
  const join=v=>{
    if(direction){near(direction[0],v[0]);near(direction[1],v[1]);}
    direction=v;
  };
  for (const [command,...args] of commands) {
    assert(args.every(Number.isFinite));
    const [x,y]=args.slice(-2);
    assert(x>=bounds.left-1e-5 && x<=bounds.right+1e-5 && y>=bounds.top-1e-5 && y<=bounds.bottom+1e-5);
    if(command==='M'){previous=[x,y];continue;}
    const [u,v]=previous, dx=x-u,dy=y-v, length=Math.hypot(dx,dy);
    if(command==='C'){
      near(distance,route.old);
      distance=0;
      const [x1,y1,x2,y2]=args;
      join(unit(x1-u,y1-v));
      direction=unit(x-x2,y-y2);
    }else if(length>1e-6){
      if(command==='L'){
        join(unit(dx,dy));
        distance+=length;
      }else{
        assert.equal(command,'A');
        const [r,,,large,sweep]=args;
        assert.equal(large,0);
        const angle=Math.asin(length/(2*r));
        const bearing=Math.atan2(dy,dx);
        const tangent=a=>[Math.cos(a),Math.sin(a)];
        const side=sweep?1:-1;
        join(tangent(bearing-angle*side));
        direction=tangent(bearing+angle*side);
        distance+=2*r*angle;
      }
    }
    previous=[x,y];
  }
  near(distance,route.next);
  return [...commands[9].slice(-2),...commands[10].slice(1)];
}
const controls=[
  box(205,205,640,58),box(208,275,138,39),box(849,205,132,58),
  box(838,275,149,43),box(280,50,123,50),box(47,399,196,196),
  box(1140,710,36,41),box(4,40,46,46),box(210,487,930,22),
  box(883,320,49,33),box(883,380,49,33),box(566,628,70,70),
];
for(const a of controls)for(const b of controls) {
  if(a===b)continue;
  const fwd=check(ctx.guideRoute(a,b,bounds)),back=check(ctx.guideRoute(b,a,bounds,true));
  for(let i=0;i<8;i+=2){near(fwd[i],back[6-i]);near(fwd[i+1],back[7-i]);}
}
console.log('Guide: tangent continuity of 264 routes, clipped corners, sliders and reverse traversal OK');

vm.runInNewContext(fs.readFileSync(require.resolve('../web/motion/guide-effects.js'),'utf8'),ctx);
for (const [w,h] of [[680,540],[740,810],[880,560],[1050,650],[1180,755],[1440,640],[1600,849],[1920,1080],[840,1200]]) {
  const help=box(w-73,53,34,34);
  const first=[box(w*.05,159,Math.min(w*.71,650),58),box(165,43,46,49),
    box(w-264,185,220,43),box(4,40,36,35)];
  for (const rect of first) {
    const scene=ctx.guideLaunch(w/2,h/2,help,rect);
    const {start,length}=scene.contour;
    const points=(scene.launch+scene.orbit+scene.arrival).match(/-?\d+(?:\.\d+)?/g).map(Number);
    near(points[0],help.left+17);
    near(points[1],help.bottom);
    const [u,v,x,y]=points.slice(-4);
    near(x,start.x);
    near(y,start.y);
    const [dx,dy]=unit(x-u,y-v);
    near(dx,start.dx);
    near(dy,start.dy);
    for (let i=0;i<points.length;i+=2) {
      assert(points[i]>=0 && points[i]<=w);
      assert(points[i+1]>=0 && points[i+1]<=h);
    }
    // At landing, even a small button must have no trailing curve left.
    const join=1200;
    near(ctx.guideTrailStart(join+length,join,length,0,1),join);
    near(ctx.guideTrailStart(0,join,length,0,0),0);
  }
}
console.log('Guide: launch and landing on 36 targets across nine window sizes OK');
