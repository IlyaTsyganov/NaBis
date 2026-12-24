package io.github.ilyatsyganov.nabis;

import android.content.Context;
import android.media.*;
import android.net.Uri;
import java.io.*;
import java.nio.*;

/** On-device mid/side reduction. Keep low frequencies, reject mono instead of creating silence. */
final class Backing {
    private static void header(RandomAccessFile out,int rate,int bytes) throws IOException {
        ByteBuffer b=ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
        b.put("RIFF".getBytes("US-ASCII")).putInt(bytes+36).put("WAVEfmt ".getBytes("US-ASCII"));
        b.putInt(16).putShort((short)1).putShort((short)1).putInt(rate).putInt(rate*2);
        b.putShort((short)2).putShort((short)16).put("data".getBytes("US-ASCII")).putInt(bytes);
        out.seek(0);
        out.write(b.array());
    }
    static void prepare(Context ctx,Uri uri,File file) throws Exception {
        MediaExtractor extractor=new MediaExtractor();
        MediaCodec decoder=null;
        try (RandomAccessFile out=new RandomAccessFile(file,"rw")) {
            extractor.setDataSource(ctx,uri,null);
            int i=0;
            while(i<extractor.getTrackCount() && !extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME).startsWith("audio/")) i++;
            if(i==extractor.getTrackCount()) throw new IOException("Нет звуковой дорожки");
            extractor.selectTrack(i);
            MediaFormat f=extractor.getTrackFormat(i);
            if(f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)!=2) throw new IOException("Нужна стереозапись");
            int rate=f.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            decoder=MediaCodec.createDecoderByType(f.getString(MediaFormat.KEY_MIME));
            decoder.configure(f,null,null,0);
            decoder.start();
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            boolean drained=false;
            out.setLength(44);
            out.seek(44);
            double low=0, energy=0, sideEnergy=0;
            int empty=0;
            while(true) {
                if(Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
                if(!drained) {
                    int in=decoder.dequeueInputBuffer(8000);
                    if(in>=0) {
                        ByteBuffer buf=decoder.getInputBuffer(in);
                        int size=extractor.readSampleData(buf,0);
                        if(size<0) {
                            drained=true;
                            decoder.queueInputBuffer(in,0,0,0,MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        } else {
                            decoder.queueInputBuffer(in,0,size,extractor.getSampleTime(),0);
                            extractor.advance();
                        }
                    }
                }
                int index=decoder.dequeueOutputBuffer(info,8000);
                if(index==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat fmt=decoder.getOutputFormat();
                    rate=fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    if(fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)!=2 ||
                      (fmt.containsKey(MediaFormat.KEY_PCM_ENCODING) && fmt.getInteger(MediaFormat.KEY_PCM_ENCODING)!=AudioFormat.ENCODING_PCM_16BIT))
                        throw new IOException("Не удалось прочитать стереозвук");
                }
                if(index<0) {
                    if(++empty>1500) throw new IOException("Декодер не отвечает");
                    continue;
                }
                empty=0;
                if(info.size>0) {
                    ByteBuffer pcm=decoder.getOutputBuffer(index).order(ByteOrder.LITTLE_ENDIAN);
                    pcm.position(info.offset).limit(info.offset+info.size);
                    ByteBuffer result=ByteBuffer.allocate(info.size/2).order(ByteOrder.LITTLE_ENDIAN);
                    double filter=1-Math.exp(-2*Math.PI*115/rate);
                    while(pcm.remaining()>=4) {
                        int a=pcm.getShort(), b=pcm.getShort();
                        double center=(a+b)*.5, side=(a-b)*.5;
                        low+=filter*(center-low);
                        energy+=center*center;
                        sideEnergy+=side*side;
                        result.putShort((short)Math.max(-32768,Math.min(32767,1.42*side+.86*low)));
                    }
                    out.write(result.array(),0,result.position());
                }
                decoder.releaseOutputBuffer(index,false);
                if(out.length()>rate*2L*720+44) throw new IOException("Максимум 12 минут");
                if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0) break;
            }
            if(out.length()<=44 || sideEnergy<=energy*.0005) throw new IOException("Одинаковые стереоканалы");
            header(out,rate,(int)out.length()-44);
        } finally {
            if(decoder!=null) decoder.release();
            extractor.release();
        }
    }
}
