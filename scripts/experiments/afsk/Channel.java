package labs.android.linktest;

import java.util.Locale;

/** End-to-end speaker, room and microphone probe. Levels are digital, never SPL. */
final class Channel {
    static final int RATE=48000, SWEEP=4800, FIRST=14400, SLOT=7200;
    static final int[] HZ={400,600,800,1000,1200,1300,1400,1500,1600,1800,2000,2200,2300,2400,2500,2600,2800,3000,3200,3600,4000};
    static final double TURN=2*Math.PI/RATE;

    static double fade(int i,int n) {
        return Math.min(1,Math.min(i,n-1-i)/240.0);
    }
    static short[] signal() {
        short[] x=new short[FIRST+SLOT*HZ.length];
        for(int i=0;i<SWEEP;i++)
            x[i]=(short)(22000*fade(i,SWEEP)*Math.sin(TURN*i*(400+1800.0*i/SWEEP)));
        for(int k=0;k<HZ.length;k++)
            for(int i=0;i<5760;i++)
                x[FIRST+k*SLOT+i]=(short)(22000*fade(i,5760)*Math.sin(TURN*i*HZ[k]));
        return x;
    }
    static double correlation(short[] x,short[] ref,int at,int stride) {
        double dot=0,a=0,b=0;
        for(int i=0;i<SWEEP;i+=stride) {
            double u=x[at+i],v=ref[i];
            dot+=u*v; a+=u*u; b+=v*v;
        }
        return Math.abs(dot)/Math.sqrt(1+a*b);
    }
    static double matched(short[] x,short[] ref,int at) {
        double dot=0;
        for(int i=0;i<SWEEP;i++) dot+=(double)x[at+i]*ref[i];
        return Math.abs(dot);
    }
    static double rms(short[] x,int start,int length) {
        double sum=0;
        for(int i=start;i<start+length;i++) sum+=(double)x[i]*x[i];
        return Math.sqrt(sum/length);
    }
    // 80 ms central window, integral cycles for every test tone.
    static double tone(short[] x,int at,int hz) {
        double re=0,im=0;
        for(int i=0;i<3840;i++){
            re+=x[at+i]*Math.cos(TURN*i*hz);
            im+=x[at+i]*Math.sin(TURN*i*hz);
        }
        return Math.hypot(re,im)*Math.sqrt(2)/3840;
    }
    static double db(double ratio) { return 20*Math.log10(Math.max(1e-8,ratio)); }

    static String measure(short[] x) {
        short[] ref=signal();
        int start=-1;
        double peak=0;
        for(int i=0;i+ref.length<=x.length;i+=4){
            double c=correlation(x,ref,i,4);
            if(c>peak){peak=c; start=i;}
        }
        if(start<0) return "no sweep";
        int coarse=start;
        peak=0;
        for(int i=Math.max(0,coarse-8);i<=coarse+8 && i+ref.length<=x.length;i++){
            double c=correlation(x,ref,i,1);
            if(c>peak){peak=c; start=i;}
        }
        if(peak<0.16) return "no sweep";
        double late=0;
        int delay=0;
        for(int d=96;d<=2400;d++){
            double c=matched(x,ref,start+d);
            if(c>late){late=c; delay=d;}
        }
        double noise=rms(x,start+9600,3840);
        int clips=0;
        for(int i=start;i<start+ref.length;i++) if(Math.abs((int)x[i])>=32767) clips++;
        StringBuilder report=new StringBuilder(String.format(Locale.ROOT,
            "channel lock=%.3f lateMs=%.2f lateDb=%.1f noiseDbFS=%.1f clips=%d",peak,delay/48.0,db(late/matched(x,ref,start)),db(noise/32768),clips));
        int strong=0;
        for(int k=0;k<HZ.length;k++) {
            int hz=HZ[k],at=start+FIRST+k*SLOT+960;
            double level=tone(x,at,hz);
            if(level>Math.max(2,noise*3)) strong++;
            double harmonics=Math.hypot(tone(x,at,2*hz),tone(x,at,3*hz));
            report.append(String.format(Locale.ROOT," %d=%.1f/%.1f",hz,db(level/32768),db(harmonics/Math.max(1,level))));
        }
        return (clips==0 && strong>=HZ.length/2 ? "valid " : "weak ")+report;
    }
}
