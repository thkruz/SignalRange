package labs.android.linktest;

/** Run with javac -d /tmp/channel Channel{,Test}.java and java -cp /tmp/channel labs.android.linktest.ChannelTest. */
public final class ChannelTest {
    public static void main(String[] args) {
        short[] ref=Channel.signal();
        short[] x=new short[ref.length+48000];
        if(!Channel.measure(x).equals("no sweep")) throw new AssertionError("silence");
        int offset=12345;
        System.arraycopy(ref,0,x,offset,ref.length);
        String flat=Channel.measure(x);
        if(!flat.startsWith("valid channel") || !flat.contains("1200=-6.5/") || !flat.contains("3000=-6.5/"))
            throw new AssertionError(flat);
        int at=offset+Channel.FIRST+4*Channel.SLOT;
        for(int i=0;i<5760;i++)
            x[at+i]=(short)(x[at+i]/2+1100*Math.sin(Channel.TURN*2400*i));
        String harmonic=Channel.measure(x);
        if(!harmonic.contains("1200=-12.5/-20.0")) throw new AssertionError(harmonic);
        System.arraycopy(ref,0,x,offset,ref.length);
        for(int i=0;i<ref.length;i++) x[offset+i+240]+=ref[i]/3;
        String echo=Channel.measure(x);
        if(!echo.contains("lateMs=5.00 lateDb=-9.5")) throw new AssertionError(echo);
        x[at]=32767;
        if(!Channel.measure(x).startsWith("weak channel")) throw new AssertionError("clip");
    }
}
