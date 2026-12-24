package io.github.ilyatsyganov.nabis;

import java.util.*;
import java.util.regex.*;

/** Integer milliseconds on the playback clock. Plain LRC has only line timestamps. */
final class Timeline {
    static final Pattern LINE = Pattern.compile("\\[(\\d{1,3}):(\\d{1,2})(?:[.:](\\d{1,3}))?\\]");
    static final Pattern MARK = Pattern.compile("<(\\d{1,3}):(\\d{1,2})(?:[.:](\\d{1,3}))?>");
    static int ms(Matcher m) {
        String s = m.group(3);
        return (Integer.parseInt(m.group(1))*60+Integer.parseInt(m.group(2)))*1000
                + (s==null ? 0 : Integer.parseInt((s+"00").substring(0,3)));
    }
    static class Word {
        String text;
        int start, end;
        Word(String t,int a,int b) { text=t; start=a; end=b; }
    }
    static class Row {
        List<Word> words = new ArrayList<>();
        String text;
        int start() { return words.get(0).start; }
        int end() { return words.get(words.size()-1).end; }
        void add(String s,int a,int b) {
            if (s.trim().isEmpty() || b<=a) return;
            String[] parts=s.trim().split("\\s+");
            int total=0, read=0;
            for(String part:parts) total+=part.length();
            for(String part:parts) {
                int begin=a+(int)((long)(b-a)*read/total);
                read+=part.length();
                words.add(new Word(part,begin,a+(int)((long)(b-a)*read/total)));
            }
        }
    }
    final List<Row> lines = new ArrayList<>();
    Timeline(String src, int duration) {
        TreeMap<Integer,String> raw=new TreeMap<>();
        for(String line:src.split("\\r?\\n")) {
            if(line.length()>4096 || raw.size()>8000) continue;
            Matcher match=LINE.matcher(line);
            List<Integer> starts=new ArrayList<>();
            int end=0;
            while(match.find()) { starts.add(ms(match)); end=match.end(); }
            String text=line.substring(end).trim();
            for(int start:starts) if(start<duration) raw.put(start,text);
        }
        for(Map.Entry<Integer,String> entry:raw.entrySet()) {
            String s=entry.getValue();
            int at=entry.getKey(), last=0;
            Integer following=raw.higherKey(at);
            int limit=following==null ? duration : following;
            Row row=new Row();
            Matcher mark=MARK.matcher(s);
            while(mark.find()) {
                int next=Math.min(limit,Math.max(at,ms(mark)));
                row.add(s.substring(last,mark.start()),at,next);
                at=next;
                last=mark.end();
            }
            String tail=s.substring(last);
            int estimated=Math.max(1500,Math.min(6500,tail.length()*115));
            row.add(tail,at,limit-at>estimated+4500 ? at+estimated : limit);
            if(row.words.isEmpty()) continue;
            // Avoid tiny TV captions when a whole verse is stored in one LRC row.
            Row chunk=new Row();
            for(Word w:row.words) {
                if(chunk.words.isEmpty() || chunk.text.length()+w.text.length()+1>38) {
                    chunk=new Row();
                    lines.add(chunk);
                    chunk.text=w.text;
                } else chunk.text+=" "+w.text;
                chunk.words.add(w);
            }
        }
    }
    int index(int now) {
        if(lines.isEmpty()) return -1;
        int a=0, b=lines.size();
        while(a<b) {
            int mid=(a+b)/2;
            if(lines.get(mid).start()<=now) a=mid+1; else b=mid;
        }
        int i=Math.max(0,a-1);
        if(now>=lines.get(i).end() && i+1<lines.size()) i++;
        return i;
    }
    int rest, left;
    void countdown(int i,int now) {
        rest=left=0;
        if(i<0) return;
        int prev=i==0 ? 0 : lines.get(i-1).end();
        for(Word w:lines.get(i).words) {
            if(now<w.start) {
                if(now>=prev && w.start-prev>=5000) { rest=w.start-prev; left=w.start-now; }
                return;
            }
            prev=w.end;
        }
    }
}
