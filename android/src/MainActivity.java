package io.github.ilyatsyganov.nabis;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.*;
import android.database.Cursor;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.media.*;
import android.net.Uri;
import android.os.*;
import android.provider.*;
import android.view.*;
import android.widget.*;
import java.util.ArrayList;
import java.io.*;

public final class MainActivity extends Activity {
    static final int LIME=0xffd3fc6a, BG=0xff111114, DIM=0xffbab8c6;
    static final int AUDIO=11, LYRICS=12, PERMISSION=14;
    final Handler handler=new Handler(Looper.getMainLooper());
    Typeface face, bold;
    boolean tv, reduce=true, preparing, picker;
    String name="", selected="", words="", info="";
    Uri audioUri;
    int offset=0, vocal=0, duration=0, serial=0;
    long reveal;
    Stage stage;
    MediaPlayer audio,voice;
    File backing;
    Thread worker;
    LinearLayout list;
    Button primary, pause;
    TextView positionLabel;
    SeekBar progress;
    boolean dragging;
    SharedPreferences saved;
    int dp(int d) { return Math.round(d*getResources().getDisplayMetrics().density); }
    int match=ViewGroup.LayoutParams.MATCH_PARENT, wrap=ViewGroup.LayoutParams.WRAP_CONTENT;
    void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(5894);
    }
    @Override public void onCreate(Bundle b) {
        super.onCreate(b);
        tv=(getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK)==Configuration.UI_MODE_TYPE_TELEVISION
            || getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)
            || !getPackageManager().hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
        face=new Typeface.Builder(getAssets(),"Manrope.ttf").setFontVariationSettings("'wght' 540").setWeight(540).build();
        bold=new Typeface.Builder(getAssets(),"Manrope.ttf").setFontVariationSettings("'wght' 790").setWeight(790).build();
        saved=getSharedPreferences("library",MODE_PRIVATE);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        File[] cache=getCacheDir().listFiles();
        if(cache!=null) for(File f:cache) if(f.getName().startsWith("backing-")) f.delete();
        home();
    }
    @Override public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        if(stage==null && !preparing) home();
    }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if(focus && (tv||stage!=null)) immersive();
    }
    TextView label(String t,int size,int color) {
        TextView v=new TextView(this);
        v.setText(t); v.setTypeface(size>=20?bold:face);
        v.setTextSize(size); v.setTextColor(color); v.setPadding(0,dp(3),0,dp(5));
        return v;
    }
    LinearLayout column() {
        LinearLayout l=new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        return l;
    }
    void paintButton(Button b,boolean focus,boolean accent) {
        GradientDrawable bg=new GradientDrawable();
        bg.setCornerRadius(dp(14));
        bg.setColor(focus?LIME:accent?0xff393249:0xff232328);
        if(focus) bg.setStroke(dp(2),Color.WHITE);
        b.setBackground(bg);
        b.setTextColor(focus?BG:accent?LIME:Color.WHITE);
    }
    Button button(String t,boolean accent,Runnable action) {
        Button b=new Button(this);
        b.setAllCaps(false); b.setText(t); b.setTypeface(bold);
        b.setTextSize(tv?18:16); b.setMinHeight(dp(tv?50:54)); b.setMinimumWidth(0);
        b.setPadding(dp(12),dp(6),dp(12),dp(6));
        b.setFocusable(true);
        paintButton(b,false,accent);
        b.setOnFocusChangeListener((v,f)->paintButton(b,f,accent));
        b.setOnClickListener(v->action.run());
        return b;
    }
    Button add(String t,boolean accent,Runnable act) {
        Button b=button(t,accent,act);
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(match,wrap);
        lp.bottomMargin=dp(9); list.addView(b,lp);
        return b;
    }
    LinearLayout page(String title,String subtitle) {
        if(tv) immersive();
        LinearLayout layout=new LinearLayout(this);
        layout.setBackgroundColor(BG);
        int px=getResources().getDisplayMetrics().widthPixels;
        int pad=tv ? px/18 : dp(20);
        layout.setPadding(pad,tv?dp(30):dp(40),pad,tv?dp(26):dp(34));
        layout.setOrientation(tv?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        LinearLayout head=column();
        TextView brand=label("на бис",tv?36:30,LIME);
        android.graphics.drawable.Drawable mark=getDrawable(getApplicationInfo().icon);
        mark.setBounds(0,0,dp(tv?52:44),dp(tv?52:44));
        brand.setCompoundDrawables(mark,null,null,null);
        brand.setCompoundDrawablePadding(dp(6));
        brand.setGravity(Gravity.CENTER_VERTICAL);
        head.addView(brand);
        TextView main=label(title,tv?28:23,Color.WHITE);
        main.setMaxLines(3);
        head.addView(main);
        TextView hint=label(subtitle,tv?16:14,DIM);
        hint.setMaxLines(tv?7:4);
        head.addView(hint);
        if(tv) {
            head.setGravity(Gravity.CENTER_VERTICAL); head.setPadding(0,0,dp(32),0);
            layout.addView(head,new LinearLayout.LayoutParams(0,match,1));
        } else layout.addView(head,new LinearLayout.LayoutParams(match,wrap));
        ScrollView scroller=new ScrollView(this);
        scroller.setFillViewport(true);
        list=column(); list.setGravity(Gravity.CENTER_VERTICAL);
        list.setPadding(0,dp(10),0,dp(10));
        scroller.addView(list,new FrameLayout.LayoutParams(match,wrap));
        layout.addView(scroller,new LinearLayout.LayoutParams(tv?0:match,tv?match:0,1));
        setContentView(layout);
        return layout;
    }
    void home() {
        picker=false;
        String intro=tv?"Выбери запись на телевизоре или USB-накопителе.\n\nСтрелки для выбора, ОК для запуска.":"Открой трек с устройства и добавь текст с метками LRC.";
        String hint=audioUri==null?intro:(words.isEmpty()?"Без текста":"Текст LRC добавлен")
                +"\n"+(reduce?"Приглушение голоса в стереозаписи. Часть инструментов тоже может стать тише.":"Играет исходный файл без изменений.");
        page(audioUri==null?"Что споём?":selected,info.isEmpty()?hint:info);
        if(audioUri!=null) {
            primary=add("Спеть",true,()->start(false));
            add(words.isEmpty()?"Добавить текст LRC":"Заменить текст LRC",false,()->choose(LYRICS));
            add(reduce?"Голос  ·  приглушить":"Готовый минус  ·  без обработки",false,()->{reduce=!reduce; info=""; home();});
            if(!words.isEmpty()) {
                add("Сдвиг текста  ·  "+offset+" мс",false,this::timing);
                add("Убрать текст",false,()->{words=""; offset=0; home();});
            }
            add("Сохранить в «Моих песнях»",false,this::saveSelection);
            add("Выбрать другой трек",false,()->choose(AUDIO));
            add("Музыка на устройстве",false,this::library);
        } else {
            primary=tv?add("Музыка на устройстве",true,this::library):add("Выбрать файл",true,()->choose(AUDIO));
            if(tv) add("Выбрать файл",false,()->choose(AUDIO));
            else add("Музыка на устройстве",false,this::library);
        }
        add("Спеть демо  ·  0:32",false,()->start(true));
        if(saved.getAll().size()>0) add("Мои песни",false,this::showSaved);
        if(tv) primary.requestFocus();
    }
    void timing() {
        picker=true;
        page("Синхронизация","Плюс покажет текст раньше, минус задержит.");
        TextView value=label(offset+" мс",22,LIME); list.addView(value);
        for(int n:new int[]{-100,100,-20,20,0}) {
            Button b=add(n==0?"Сбросить":(n>0?"+":"")+n+" мс",false,()->{
                offset=n==0?0:Math.min(60000,Math.max(-60000,offset+n)); value.setText(offset+" мс");
            });
            if(n==-100) b.requestFocus();
        }
        add("Готово",true,this::home);
    }
    void message(String t) { Toast.makeText(this,t,Toast.LENGTH_LONG).show(); }
    void choose(int what) {
        Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        if(what==AUDIO) intent.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"audio/*","video/*"});
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try { startActivityForResult(intent,what); }
        catch(ActivityNotFoundException ex) { if(what==AUDIO) library(); else message("Нужен файловый менеджер с выбором документов."); }
    }
    static String read(InputStream raw) throws IOException {
        try(InputStream in=raw; ByteArrayOutputStream data=new ByteArrayOutputStream()) {
            byte[] buf=new byte[4096]; int n;
            while((n=in.read(buf))!=-1) {
                if(data.size()+n>400000) throw new IOException("Слишком большой текст");
                data.write(buf,0,n);
            }
            return data.toString("UTF-8");
        }
    }
    @Override public void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if(result!=RESULT_OK || data==null || data.getData()==null) return;
        Uri uri=data.getData();
        if(!"content".equals(uri.getScheme())) return;
        try {
            if(request==LYRICS) {
                String s=read(getContentResolver().openInputStream(uri));
                if(!Timeline.LINE.matcher(s).find()) { message("Нужен LRC с метками времени в кодировке UTF-8."); return; }
                words=s; info=""; home();
            } else {
                String display=uri.getLastPathSegment();
                try(Cursor c=getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)) {
                    if(c!=null && c.moveToFirst()) display=c.getString(0);
                }
                select(uri,display);
            }
        } catch(Exception e) { message("Не удалось открыть файл."); }
    }
    void select(Uri uri,String title) {
        audioUri=uri; selected=title==null?"Моя песня":title.replaceFirst("\\.[a-zA-Z0-9]{2,5}$","");
        info=""; words=""; offset=0; reduce=true; home();
    }
    void saveSelection() {
        try {
            if(!"media".equals(audioUri.getAuthority())) getContentResolver().takePersistableUriPermission(audioUri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
            org.json.JSONObject o=new org.json.JSONObject();
            o.put("name",selected).put("lrc",words).put("reduce",reduce).put("offset",offset);
            saved.edit().putString(audioUri.toString(),o.toString()).apply();
            message("Ссылка на файл и текст сохранены. Оставь исходный файл на месте.");
        } catch(Exception e) { message("Хранилище не разрешило сохранить ссылку. Выбери файл через системное меню."); }
    }
    void showSaved() {
        picker=true;
        page("Мои песни","Нажми ОК, чтобы выбрать трек. Долгое нажатие убирает его из списка.");
        for(String key:saved.getAll().keySet()) {
            try {
                org.json.JSONObject o=new org.json.JSONObject(saved.getString(key,""));
                Button b=add(o.optString("name"),false,()->{
                    audioUri=Uri.parse(key); selected=o.optString("name");
                    words=o.optString("lrc"); reduce=o.optBoolean("reduce"); offset=o.optInt("offset"); info=""; home();
                });
                b.setOnLongClickListener(v->{
                    new AlertDialog.Builder(this).setMessage("Убрать из списка? Исходный файл останется на месте.")
                      .setNegativeButton("Отмена",null).setPositiveButton("Убрать",(d,n)->{
                        saved.edit().remove(key).apply();
                        try { getContentResolver().releasePersistableUriPermission(Uri.parse(key),Intent.FLAG_GRANT_READ_URI_PERMISSION); }
                        catch(Exception ignored) {}
                        home();
                      }).show(); return true;
                });
            } catch(Exception ignored) {}
        }
        add("Назад",false,this::home);
        list.getChildAt(0).requestFocus();
    }
    String permission() {
        return Build.VERSION.SDK_INT>=33?"android.permission.READ_MEDIA_AUDIO":"android.permission.READ_EXTERNAL_STORAGE";
    }
    void library() {
        if(checkSelfPermission(permission())!=PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{permission()},PERMISSION); return;
        }
        picker=true;
        page("На устройстве","Аудиозаписи из медиатеки устройства. Подключённый накопитель появится после сканирования системой.");
        Uri base=MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        try(Cursor c=getContentResolver().query(base,new String[]{"_id","title","artist"},"duration>1000",null,"title ASC")) {
            if(c!=null) while(c.moveToNext()) {
                String t=c.getString(1), a=c.getString(2);
                final String song=(a==null||a.equals("<unknown>")?"":a+" — ")+t;
                final Uri u=ContentUris.withAppendedId(base,c.getLong(0));
                add(song,false,()->select(u,song));
            }
        } catch(Exception e) { message("Нет доступа к медиатеке."); }
        if(list.getChildCount()==0) list.addView(label("Аудиозаписи не найдены",17,DIM));
        Button back=add("Назад",false,this::home);
        if(!list.getChildAt(0).requestFocus()) back.requestFocus();
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results) {
        super.onRequestPermissionsResult(code,names,results);
        if(code==PERMISSION && results.length>0 && results[0]==0) library();
        else message("Можно выбрать отдельный файл без доступа ко всей медиатеке.");
    }

    void start(boolean demo) {
        if(preparing) return;
        name=demo?"Весь город поёт":selected;
        vocal=0;
        if(!demo && reduce) {
            preparing=true;
            int job=++serial;
            page(name,"Приглушаю вокал на устройстве. Исходный файл останется без изменений.");
            list.addView(new ProgressBar(this));
            add("Отменить",false,this::leave).requestFocus();
            final File wav=new File(getCacheDir(),"backing-"+System.nanoTime()+".wav");
            final Uri source=audioUri;
            worker=new Thread(()->{
                try {
                    Backing.prepare(this,source,wav);
                    handler.post(()->{
                        if(job!=serial) { wav.delete(); return; }
                        preparing=false; backing=wav; play(false);
                    });
                } catch(Exception e) {
                    wav.delete();
                    handler.post(()->{
                        if(job!=serial) return;
                        preparing=false; reduce=false;
                        info="Не получилось приглушить голос. Нужна стереозапись до 12 минут. Можно спеть под исходный файл.";
                        home();
                    });
                }
            });
            worker.start();
        } else play(demo);
    }
    void play(boolean demo) {
        try {
            audio=new MediaPlayer();
            String text=words;
            if(demo) {
                try(AssetFileDescriptor fd=getAssets().openFd("demo.mp3")) {
                    audio.setDataSource(fd.getFileDescriptor(),fd.getStartOffset(),fd.getLength());
                }
                text=read(getAssets().open("demo.lrc"));
            } else audio.setDataSource(this,audioUri);
            audio.prepare(); duration=audio.getDuration();
            if(duration<=0) throw new IOException();
            if(backing!=null) {
                voice=new MediaPlayer();
                voice.setDataSource(backing.getAbsolutePath()); voice.prepare();
                MediaPlayer original=audio; audio=voice; voice=original;
                duration=Math.min(audio.getDuration(),voice.getDuration());
                setVocal(0);
            }
            audio.setOnCompletionListener(mp->{if(mp==audio) leave();});
            audio.setOnErrorListener((mp,what,extra)->{ if(mp==audio) leave(); return true; });
            stage=new Stage(this,new Timeline(text,duration));
            stage.demo=demo;
            FrameLayout box=new FrameLayout(this);
            box.addView(stage,new FrameLayout.LayoutParams(match,match));
            if(!tv) touchPanel(box);
            setContentView(box);
            stage.requestFocus();
            immersive();
            toggle();
            handler.post(tick);
        } catch(Exception e) {
            android.util.Log.e("NaBis","Playback failed: "+e.getClass().getSimpleName());
            leave(); message("Не удалось воспроизвести файл. Проверь доступ и формат записи.");
        }
    }
    void touchPanel(FrameLayout box) {
        LinearLayout controls=column(); controls.setPadding(dp(12),0,dp(12),dp(10));
        positionLabel=label("",13,DIM); positionLabel.setGravity(Gravity.CENTER);
        controls.addView(positionLabel);
        progress=new SeekBar(this); progress.setMax(duration);
        progress.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(SeekBar s,int v,boolean byUser) {}
            public void onStartTrackingTouch(SeekBar s){dragging=true;}
            public void onStopTrackingTouch(SeekBar s){seek(s.getProgress());dragging=false;}
        });
        controls.addView(progress,new LinearLayout.LayoutParams(match,dp(32)));
        LinearLayout row=new LinearLayout(this);
        pause=button("Пауза",true,this::toggle);
        Button[] buttons={button("Назад",false,this::leave),button("−5",false,()->seek(position()-5000)),pause,button("+5",false,()->seek(position()+5000))};
        for(Button b:buttons) {
            LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,dp(48),1); p.setMargins(dp(2),0,dp(2),0);
            b.setTextSize(14); b.setPadding(0,0,0,0); row.addView(b,p);
        }
        controls.addView(row);
        box.addView(controls,new FrameLayout.LayoutParams(match,wrap,Gravity.BOTTOM));
        if(voice!=null) {
            LinearLayout mix=new LinearLayout(this);
            TextView value=label("Вокал  0%",14,LIME); mix.addView(value);
            SeekBar level=new SeekBar(this); level.setMax(100);
            level.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
                public void onProgressChanged(SeekBar b,int v,boolean u){setVocal(v);value.setText("Вокал  "+v+"%");}
                public void onStartTrackingTouch(SeekBar s){}
                public void onStopTrackingTouch(SeekBar s){}
            });
            mix.addView(level,new LinearLayout.LayoutParams(dp(160),dp(36)));
            box.addView(mix,new FrameLayout.LayoutParams(wrap,wrap,Gravity.TOP|Gravity.CENTER_HORIZONTAL));
        }
    }
    final Runnable tick=new Runnable() {
        public void run() {
            if(stage==null) return;
            int p=position();
            if(progress!=null && !dragging) {
                progress.setProgress(p);
                positionLabel.setText(Stage.clock(p)+" / "+Stage.clock(duration));
            }
            if(voice!=null && playing() && Math.abs(voice.getCurrentPosition()-p)>95)
                voice.seekTo(p,MediaPlayer.SEEK_CLOSEST);
            handler.postDelayed(this,350);
        }
    };
    void setVocal(int percent) {
        if(voice==null) return;
        vocal=Math.max(0,Math.min(100,percent));
        float a=vocal/100f;
        audio.setVolume(1-a,1-a); voice.setVolume(a,a);
    }
    int position() { return audio==null ? 0 : audio.getCurrentPosition(); }
    boolean playing() { return audio!=null && audio.isPlaying(); }
    boolean hud() { return SystemClock.elapsedRealtime()<reveal; }
    void wake() { reveal=SystemClock.elapsedRealtime()+4200; if(stage!=null) stage.invalidate(); }
    void toggle() {
        if(audio==null) return;
        if(playing()) { audio.pause(); if(voice!=null) voice.pause(); }
        else { audio.start(); if(voice!=null) voice.start(); }
        if(pause!=null) pause.setText(playing()?"Пауза":"Играть");
        stage.setContentDescription(playing()?"Караоке · воспроизведение":"Караоке · пауза");
        wake();
    }
    void seek(int ms) {
        int p=Math.max(0,Math.min(duration-1,ms));
        audio.seekTo(p,MediaPlayer.SEEK_CLOSEST);
        if(voice!=null) voice.seekTo(p,MediaPlayer.SEEK_CLOSEST);
        wake(); if(stage!=null) stage.postInvalidateDelayed(180);
    }
    void cleanup() {
        serial++; preparing=false;
        if(worker!=null) {worker.interrupt();worker=null;}
        handler.removeCallbacks(tick);
        if(audio!=null) audio.release();
        if(voice!=null) voice.release();
        if(backing!=null) backing.delete();
        backing=null; audio=voice=null; stage=null; pause=null; progress=null; dragging=false;
    }
    void leave() { cleanup(); home(); }
    @Override public void onBackPressed() {
        if(stage!=null||preparing) leave();
        else if(picker) home();
        else if(audioUri!=null) {audioUri=null; info=words=""; offset=0; home();}
        else super.onBackPressed();
    }
    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        if(stage!=null && e.getAction()==KeyEvent.ACTION_DOWN) {
            int k=e.getKeyCode();
            switch(k) {
                case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER:
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: case KeyEvent.KEYCODE_SPACE:
                    if(e.getRepeatCount()==0) toggle(); return true;
                case KeyEvent.KEYCODE_MEDIA_PLAY: if(!playing()) toggle(); return true;
                case KeyEvent.KEYCODE_MEDIA_PAUSE: if(playing()) toggle(); return true;
                case KeyEvent.KEYCODE_DPAD_LEFT: case KeyEvent.KEYCODE_MEDIA_REWIND: seek(position()-5000); return true;
                case KeyEvent.KEYCODE_DPAD_RIGHT: case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: seek(position()+5000); return true;
                case KeyEvent.KEYCODE_DPAD_UP: case KeyEvent.KEYCODE_DPAD_DOWN:
                    if(voice!=null) setVocal(vocal+(k==KeyEvent.KEYCODE_DPAD_UP?5:-5));
                    wake(); return true;
                case KeyEvent.KEYCODE_MEDIA_STOP: leave(); return true;
            }
        }
        return super.dispatchKeyEvent(e);
    }
    @Override protected void onPause() {if(playing()) toggle(); super.onPause();}
    @Override protected void onDestroy() {cleanup(); super.onDestroy();}
}
