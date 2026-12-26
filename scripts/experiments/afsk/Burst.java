package labs.android.linktest;

import java.util.Arrays;

// 1200/2200 Hz continuous-phase FSK at 1200 symbols/s. A mark advances
// one full turn per symbol, a space advances 11/6 turns. Six phase states
// and the preceding six symbols describe the channel's recent input.
final class Burst {
    static final int S=8, MEMORY=7, MASK=(1<<(MEMORY-1))-1, STATES=6*(MASK+1);
    static final int FRAME=104, SYNC=0xd3917a4c;
    static final double PI=Math.PI;
    static int bit(byte[] data,int i) { return (data[i/8]>>(7-i%8))&1; }
    static int advance(int phase,int b) { return (phase+5+b)%6; }

    // Locate the known leader using normalized quadrature correlation.
    static int locate(double[] x,byte[] leader) {
        int len=leader.length*8*S;
        double[] a=new double[len], b=new double[len];
        double phase=0;
        for(int i=0;i<len;i++){
            phase+=2*PI*(bit(leader,i/S)==1?1200:2200)/9600;
            a[i]=Math.sin(phase);
            b[i]=Math.cos(phase);
        }
        double best=0;
        int peak=-1;
        for(int i=0;i+len<x.length;i++){
            double u=0,v=0,p=0;
            for(int j=32;j<len;j+=4){
                double y=x[i+j];
                u+=y*a[j]; v+=y*b[j]; p+=y*y;
            }
            double score=(u*u+v*v)/(1+p);
            if(score>best){best=score;peak=i;}
        }
        return best>4?peak:-1;
    }
    // For each output sample regress against the in-phase and quadrature
    // components of the seven adjacent tones. Fit only the known leader.
    static double[] features(int phase,int bits) {
        double[] f=new double[4*MEMORY];
        for(int i=0;i<MEMORY;i++){
            int b=(bits>>(MEMORY-1-i))&1;
            f[i*4+b*2]=Math.cos(phase*PI/3);
            f[i*4+b*2+1]=Math.sin(phase*PI/3);
            phase=advance(phase,b);
        }
        return f;
    }
    static double[][] templates(double[] x,int start,byte[] leader){
        int n=4*MEMORY;
        double[][] gram=new double[n][n+S];
        int phase=0;
        for(int i=0;i+MEMORY<=leader.length*8;i++){
            int bits=0;
            for(int j=0;j<MEMORY;j++) bits=bits*2+bit(leader,i+j);
            if(i>=24){
                double[] f=features(phase,bits);
                for(int j=0;j<n;j++){
                    for(int k=0;k<n;k++) gram[j][k]+=f[j]*f[k];
                    for(int k=0;k<S;k++) gram[j][n+k]+=f[j]*x[start+(i+4)*S+k];
                }
            }
            phase=advance(phase,bit(leader,i));
        }
        for(int i=0;i<n;i++) gram[i][i]+=0.5;
        for(int i=0;i<n;i++){
            double pivot=gram[i][i];
            for(int k=i;k<n+S;k++) gram[i][k]/=pivot;
            for(int j=0;j<n;j++) if(i!=j){
                double m=gram[j][i];
                for(int k=i;k<n+S;k++) gram[j][k]-=m*gram[i][k];
            }
        }
        double[][] t=new double[STATES*2][S];
        for(int j=0;j<t.length;j++){
            double[] f=features(j>>MEMORY,j&((1<<MEMORY)-1));
            for(int k=0;k<n;k++) for(int s=0;s<S;s++) t[j][s]+=f[k]*gram[k][n+s];
        }
        return t;
    }
    static int next(int branch){
        return advance(branch>>MEMORY,(branch>>(MEMORY-1))&1)*(MASK+1)+(branch&MASK);
    }

    // Reacquire symbol timing, carrier phase, and gain from each frame marker.
    // Only the 32-bit marker is known. Payload and CRC never enter path scoring.
    static byte[] packet(double[] x,int pos,double[][] t,int[] timing){
        double best=-1,scale=1;
        int offset=0;
        for(int delta=timing[0]-8;delta<=timing[0]+8;delta++){
            int base=pos+delta;
            if(base<0 || base+(FRAME+4)*S>=x.length) continue;
            for(int initial=0;initial<6;initial++){
                int phase=initial;
                double dot=0,pp=0,xx=0;
                for(int i=0;i<=32-MEMORY;i++){
                    int bits=(SYNC>>>(32-MEMORY-i))&127;
                    double[] pred=t[phase*128+bits];
                    for(int s=0;s<S;s++){
                        double y=x[base+(i+4)*S+s];
                        dot+=pred[s]*y; pp+=pred[s]*pred[s]; xx+=y*y;
                    }
                    phase=advance(phase,bits>>6);
                }
                double score=dot/Math.sqrt(1+pp*xx);
                if(score>best){ best=score; scale=dot/(1+pp); offset=delta; }
            }
        }
        if(best<0.2) return null;
        timing[0]=offset;
        int len=FRAME+3;
        int[][] back=new int[len][STATES];
        double[] costs=new double[STATES], tmp=new double[STATES];
        for(int i=MEMORY-1;i<len;i++){
            int at=pos+offset+(i-2)*S;
            Arrays.fill(tmp,Double.POSITIVE_INFINITY);
            for(int state=0;state<STATES;state++){
                if(!Double.isFinite(costs[state])) continue;
                for(int b=0;b<2;b++){
                    if(i<32 && b!=((SYNC>>>(31-i))&1)) continue;
                    int branch=2*state+b;
                    double[] pred=t[branch];
                    double cost=costs[state];
                    for(int j=0;j<S;j++){
                        double e=x[at+j]-scale*pred[j];
                        cost+=e*e;
                    }
                    int dest=next(branch);
                    if(cost<tmp[dest]){ tmp[dest]=cost; back[i][dest]=state; }
                }
            }
            double[] swap=tmp;tmp=costs;costs=swap;
        }
        int state=0;
        for(int j=1;j<STATES;j++) if(costs[j]<costs[state]) state=j;
        byte[] out=new byte[9];
        for(int i=len-1;i>=32;i--){
            if(i<FRAME) out[(i-32)/8]|=(state&1)<<(7-i%8);
            state=back[i][state];
        }
        return out;
    }

    static boolean checksum(byte[] bytes) {
        int crc=65535;
        for (int i=0;i<7;i++) {
            crc ^= (bytes[i]&255)<<8;
            for (int j=0;j<8;j++) crc=((crc<<1)^((crc&32768)!=0 ? 0x1021 : 0))&65535;
        }
        return crc==((bytes[7]&255)<<8 | (bytes[8]&255));
    }

    static String decode(short[] samples,byte[] pilot,byte[] reference){
        double[] x=new double[samples.length/5];
        for(int i=0;i<x.length;i++) for(int j=0;j<5;j++) x[i]+=samples[i*5+j]/5.0;
        int start=locate(x,pilot);
        if(start<0) return "no leader";
        double[][] t=templates(x,start,pilot);
        int[] timing={0};
        int pass=0,bad=0,lost=0;
        int frames=reference.length/9;
        for(int i=0;i<frames;i++){
            byte[] bytes=packet(x,start+(pilot.length*8+i*FRAME)*S,t,timing);
            if(bytes==null){ lost++;continue; }
            int errors=0;
            for(int k=0;k<9;k++) errors+=Integer.bitCount((bytes[k]^reference[i*9+k])&255);
            if(errors==0 && checksum(bytes)) pass++;
            bad+=errors;
        }
        return "passed="+pass+"/"+frames+" bitErrors="+bad+" lost="+lost+" timing="+timing[0]+" start="+start;
    }
}
