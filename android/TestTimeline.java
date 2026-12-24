package io.github.ilyatsyganov.nabis;

public class TestTimeline {
    public static void main(String[] args) {
        Timeline t=new Timeline("[00:00]<00:00>A<00:01><00:05.999>B<00:07><00:12>C<00:13>\n[00:23]D",30000);
        assert t.lines.get(0).words.size()==3;
        t.countdown(t.index(1300),1300); assert t.rest==0;
        t.countdown(t.index(7000),7000); assert t.rest==5000 && t.left==5000;
        t.countdown(t.index(9500),9500); assert t.rest==5000 && t.left==2500;
        t.countdown(t.index(12000),12000); assert t.left==0;
        t.countdown(t.index(18000),18000); assert t.rest==10000 && t.left==5000;
        t.countdown(t.index(0),0); assert t.rest==0;
        System.out.println("Android word gaps and countdown OK");
    }
}
