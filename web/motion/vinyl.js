// Draw the lacquer, its rotating label and a printed sleeve at independent depths.
(() => {
  const tau=Math.PI*2, clamp=x=>Math.min(1,Math.max(0,x));
  const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
  const sub=(x,a,b)=>smooth((x-a)/(b-a));
  function cache(w,draw){
    const c=document.createElement('canvas');c.width=c.height=w*3;
    const g=c.getContext('2d');g.scale(3,3);g.translate(w/2,w/2);draw(g);return c;
  }
  function disk(g,r,c){g.fillStyle=c;g.beginPath();g.arc(0,0,r,0,tau);g.fill()}
  function ring(g,r,c,l=1){g.strokeStyle=c;g.lineWidth=l;g.beginPath();g.arc(0,0,r,0,tau);g.stroke()}
  function gradient(l,cols){cols.forEach(([p,c])=>l.addColorStop(p,c));return l}
  function logo(g,x,y,w,color){
    g.save();g.translate(x,y);g.scale(w/45,w/45);
    g.strokeStyle=color;g.lineWidth=5;g.lineCap='round';g.transform(1,0,-.2,1,0,0);
    [[-16,-1,6],[-8,-10,11],[0,-17,16],[8,-13,7],[16,-6,1]].forEach(([x,l,r])=>{
      g.beginPath();g.moveTo(x,l);g.lineTo(x,r);g.stroke();
    });g.restore();
  }
  function print(g,s,x,y,n,color,weight=800,align='left'){
    g.font=weight+' '+n+'px Manrope,Arial';g.fillStyle=color;g.textAlign=align;
    g.fillText(s,x,y);
  }
  let sleeve, grooves, sticker, light;
  const ink='#141121',paper='#d6fa65',iris='#b598ff';
  function load(){
    sleeve=cache(376,g=>{
      g.beginPath();g.roundRect(-181,-181,362,362,4);g.clip();
      g.fillStyle=gradient(g.createLinearGradient(-175,-130,150,180),[[0,'#e1ff7f'],[.5,paper],[1,'#9bce2a']]);g.fillRect(-182,-182,364,364);
      g.save();g.translate(-6,53);g.rotate(-.43);
      for(let i=0;i<27;i++){
        const dy=i*13;
        g.beginPath();
        g.moveTo(-320,dy-40);g.bezierCurveTo(-100,dy-195,12,dy+65,146,dy-65);g.bezierCurveTo(194,dy-112,224,dy-179,300,dy-112);
        g.lineTo(360,420);g.lineTo(-340,420);g.closePath();
        g.fillStyle=i%2===0?ink:iris;g.fill();
      }g.restore();
      g.save();g.translate(-152,-142);logo(g,18,0,34,ink);
      print(g,'на бис',43,10,31,ink);g.restore();
      g.fillStyle=paper;g.beginPath();g.roundRect(68,-153,65,21,10);g.fill();print(g,'STEREO',127,-137,12,ink,800,'right');
      g.beginPath();g.roundRect(68,-153,65,21,10);g.strokeStyle=ink;g.lineWidth=1.2;g.stroke();

      // Deliberately offset the ink plate along the seam, as on a folded record jacket.
      g.fillStyle=gradient(g.createLinearGradient(-182,0,-165,0),[[0,'#0006'],[.15,'#fff6'],[.38,'#0002'],[.53,'#0000'],[.67,'#fff3'],[1,'#fff0']]);g.fillRect(-182,-181,17,362);
      g.fillStyle=gradient(g.createLinearGradient(158,0,181,0),[[0,'#0c002400'],[.85,'#0c002418'],[1,'#21013388']]);g.fillRect(158,-181,24,362);
      g.strokeStyle='#ffffff46';g.lineWidth=2;g.strokeRect(-180,-180,360,360);
      g.fillStyle='#15121f';g.beginPath();g.roundRect(-155,121,118,35,3);g.fill();
      print(g,'NA BIS   /   01',-144,144,14,'#efeaff');
      // Fine print texture using deterministic grain.
      const pix=g.getImageData(0,0,1128,1128);let seed=10;
      for(let i=0;i<pix.data.length;i+=4){
        seed=Math.imul(seed,1664525)+1013904223|0;
        const d=(seed>>>28)-8;
        for(let j=0;j<3;j++)pix.data[i+j]+=d;
      }
      g.putImageData(pix,0,0);
    });
    grooves=cache(368,g=>{
      disk(g,180,'#090810');ring(g,179.1,'#837298',1.25);
      ring(g,177,'#0b0810',2);ring(g,175.8,'#565060',.9);
      let seed=1234;
      for(let i=0;i<247;i++){
        const r=174.5-i*.43;
        if([91,115,137,160].some(j=>Math.abs(r-j)<1.6))continue;
        seed=Math.imul(seed,1664525)+1013904223|0;
        ring(g,r,'rgba(136,122,166,'+(.065+(seed>>>24)*.0011)+')',.28);
      }
      for(const r of [68,91,115,137,160])ring(g,r,'#6a6185a0',.5);
      ring(g,65,'#000',6);ring(g,63,'#463553',.8);
      // The lacquer's fixed anisotropic reflection stays in the room while the record turns.
      const a=g.createConicGradient(.2,0,0);
      [[0,'#0000'],[.038,'#0005'],[.084,'#aca6ff14'],[.11,'#afa4ff65'],[.127,'#f8f2ff86'],[.15,'#c7c3ff30'],[.177,'#8280ff25'],[.224,'#10071460'],[.29,'#0001'],[.36,'#9c84cc30'],[.379,'#e0ff972b'],[.41,'#08062011'],[.48,'#0005']].forEach(([p,c])=>{a.addColorStop(p,c);a.addColorStop(p+.5,c)});
      a.addColorStop(1,'#0000');disk(g,179,a);
    });
    sticker=cache(128,g=>{
      disk(g,61,paper);ring(g,60.5,'#c2ff42',1);disk(g,52,'#dffb84');
      ring(g,51.5,ink,.5);ring(g,15,'#90a047',.65);
      for(let r=16;r<50;r+=3)ring(g,r,'#a4a73c36',.35);
      logo(g,0,-33,21,ink);
      print(g,'на бис',0,36,13,ink,800,'center');
      print(g,'A',-32,4,13,ink,800,'center');
      print(g,'33⅓',33,3,8,ink,800,'center');
      disk(g,8,'#a8c746');ring(g,7.7,'#f4ffc5',1);disk(g,5.6,'#110e18');
    });
    light=cache(368,g=>{
      const a=g.createConicGradient(0,0,0);
      gradient(a,[[0,'#0000'],[.2,'#0000'],[.22,'#cdff841e'],[.25,'#0000'],[.35,'#0000'],[.4,'#ffbdfb1d'],[.44,'#c388ff23'],[.52,'#0000'],[.79,'#0000'],[.87,'#a5eaff27'],[1,'#0000']]);
      disk(g,178,a);
      for(let i=0;i<8;i++){
        g.beginPath();g.arc(0,0,76+i*12,.35+i*.5,.53+i*.5);
        g.strokeStyle='#c4bbff43';g.lineWidth=.6;g.stroke();
      }
    });
  }
window.recordArt=()=>{if(!sleeve)load();return {grooves,sleeve,light,sticker}};})();
