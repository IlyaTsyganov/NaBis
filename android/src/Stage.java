package io.github.ilyatsyganov.nabis;

import android.graphics.*;
import android.text.TextPaint;
import android.text.TextUtils;
import android.view.View;
import java.util.Locale;

final class Stage extends View {
    final MainActivity owner;
    final Timeline timeline;
    final TextPaint paint=new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
    final Typeface face;
    Shader backdrop;
    boolean demo;
    static String clock(int ms) {
        return String.format(Locale.ROOT,"%d:%02d",ms/60000,(ms/1000)%60);
    }
    Stage(MainActivity host, Timeline timeline) {
        super(host);
        owner=host;
        this.timeline=timeline;
        face=Typeface.create(host.face,Typeface.BOLD);
        paint.setTypeface(face);
        paint.setTextAlign(Paint.Align.CENTER);
        setKeepScreenOn(true);
        setFocusable(true);
        setContentDescription("Караоке");
        setOnClickListener(v -> owner.toggle());
    }
    @Override protected void onSizeChanged(int w,int h,int oldW,int oldH) {
        backdrop=new RadialGradient(w*.74f,h*.14f,Math.max(w,h)*.86f,
            new int[]{0xff40325f,0xff201b36,0xff101018},null,Shader.TileMode.CLAMP);
    }
    void text(Canvas c,String s,float x,float y,float size,int color) {
        paint.setTextSize(size); paint.setColor(color);
        c.drawText(s,x,y-(paint.ascent()+paint.descent())*.5f,paint);
    }
    @Override protected void onDraw(Canvas c) {
        int w=getWidth(), h=getHeight();
        paint.setShader(backdrop); paint.setColor(Color.WHITE);
        c.drawPaint(paint); paint.setShader(null);
        if(owner.audio==null) return;
        int pos=owner.position(), now=pos+(demo?0:owner.offset);
        int i=timeline.index(now);
        Timeline.Row row=i<0 ? null : timeline.lines.get(i);
        float x=w*.5f, y=h*(!owner.tv && w>h?.35f:.435f);
        boolean finished=row!=null && now>row.end()+750 && i==timeline.lines.size()-1;
        String title=owner.name;
        String upper=row==null || finished ? title : row.text;
        String lower=row==null ? "Инструментал" :
            finished || i+1>=timeline.lines.size() ? "" : timeline.lines.get(i+1).text;
        float font=Math.min(h*(!owner.tv && w>h?.082f:.102f),w*.09f);
        paint.setTextSize(font);
        float widest=Math.max(paint.measureText(upper),paint.measureText(lower));
        font*=Math.min(1,w*.88f/Math.max(1,widest));
        float label=Math.min(w*.042f,h*.036f);
        paint.setTextSize(label);
        String top=TextUtils.ellipsize(title,paint,w*.80f,TextUtils.TruncateAt.END).toString();
        if(owner.tv || owner.voice==null || w<h) text(c,top,x,h*.096f,label,0xffd5cfe3);
        text(c,upper,x,y,font,Color.WHITE);
        text(c,lower,x,y+font*1.52f+h*.015f,font,Color.WHITE);
        if(row!=null && !finished) {
            float width=paint.measureText(upper);
            float origin=x-width*.5f, progress=0;
            int character=0;
            for(Timeline.Word word:row.words) {
                if(now<word.start) break;
                float before=paint.measureText(upper,0,character);
                float part=Math.min(1,(now-word.start)/(float)Math.max(1,word.end-word.start));
                progress=before+part*paint.measureText(word.text);
                character+=word.text.length()+1;
            }
            c.save();
            c.clipRect(origin-font*.08f,y-font,origin+progress,y+font);
            if(progress>0) text(c,upper,x,y,font,MainActivity.LIME);
            c.restore();
            float base=y+font*.77f;
            paint.setColor(0x55ffffff);
            c.drawRect(origin,base,origin+width,base+Math.max(2,h*.005f),paint);
            paint.setColor(MainActivity.LIME);
            c.drawRect(origin,base,origin+progress,base+Math.max(2,h*.005f),paint);
        }
        timeline.countdown(i,now);
        if(timeline.rest>0) {
            float r=Math.min(w*.08f,h*.062f), cy=h*(!owner.tv && w>h?.205f:.25f);
            paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(r*.12f);
            paint.setColor(0x50ffffff);
            c.drawCircle(x,cy,r,paint);
            paint.setColor(MainActivity.LIME);
            c.drawArc(x-r,cy-r,x+r,cy+r,-90,360f*timeline.left/timeline.rest,false,paint);
            paint.setStyle(Paint.Style.FILL);
            String seconds=String.valueOf((timeline.left+999)/1000);
            text(c,seconds,x,cy,r*(seconds.length()>2?.78f:1f),MainActivity.LIME);
        }
        if(owner.tv && (owner.hud() || !owner.playing())) {
            String state=owner.playing() ? "Пауза" : "Продолжить";
            text(c,"◀  5 с    ОК  "+state+"    5 с  ▶"+(owner.voice==null?"":"     ▲ ▼  Вокал  "+owner.vocal+"%"),x,h*.805f,label,MainActivity.LIME);
            text(c,clock(pos)+"   /   "+clock(owner.duration)+"       Назад  ·  Меню",x,h*.89f,label*.88f,0xffdcd7ea);
        }
        float bottom=h-Math.max(5,h*.009f);
        paint.setColor(0x52ffffff); c.drawRect(0,bottom,w,h,paint);
        paint.setColor(MainActivity.LIME);
        c.drawRect(0,bottom,w*Math.min(1,pos/(float)Math.max(owner.duration,1)),h,paint);
        if(owner.playing()) postInvalidateOnAnimation();
    }
}
