package labs.android.linktest;

import java.util.Arrays;

// Continuous phase FSK with frequencies in sixths of a turn per symbol. Six phase states
// and the preceding six symbols describe the channel's recent input.
final class Burst {
    static final int S=8, HISTORY=6, MASK=(1<<HISTORY)-1, STATES=6*(MASK+1);
    final int memory;
    static final int FRAME=104, SYNC=0xd3917a4c;
    static final double PI=Math.PI;
    static int bit(byte[] data,int i) { return (data[i/8]>>(7-i%8))&1; }
    final int baud,mark,space;
    Burst(byte[] profile) {
        if(profile.length!=44) throw new IllegalArgumentException("Expected profile and 40-byte leader");
        baud=((profile[0]&255)<<8) | (profile[1]&255);
        // Cover longer echoes at high symbol rates. Keep only the best path's
        // older symbols for each state to bound the size of the trellis.
        memory=baud>=2400?12:7;
        mark=profile[2]&255;
        space=profile[3]&255;
        if(baud<1200 || baud>6000 || mark==0 || space<=mark || space*baud>18000)
            throw new IllegalArgumentException("Invalid FSK profile");
    }
    int advance(int phase,int b) { return (phase+(b==1?mark:space))%6; }

    // Locate the known leader using normalized quadrature correlation.
    int locate(double[] x,byte[] leader) {
        int len=leader.length*8*S;
        double[] a=new double[len], b=new double[len];
        double phase=0;
        for(int i=0;i<len;i++){
            phase+=PI*(bit(leader,i/S)==1?mark:space)/(3*S);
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
    // components of the adjacent tones. Fit only the known leader.
    double[] features(int phase,int bits) {
        double[] f=new double[4*memory];
        for(int i=0;i<memory;i++){
            int b=(bits>>(memory-1-i))&1;
            f[i*4+b*2]=Math.cos(phase*PI/3);
            f[i*4+b*2+1]=Math.sin(phase*PI/3);
            phase=advance(phase,b);
        }
        return f;
    }
    double[][] templates(double[] x,int start,byte[] leader){
        int n=4*memory;
        double[][] gram=new double[n][n+S];
        int phase=0;
        for(int i=0;i+memory<=leader.length*8;i++){
            int bits=0;
            for(int j=0;j<memory;j++) bits=bits*2+bit(leader,i+j);
            if(i>=24){
                double[] f=features(phase,bits);
                for(int j=0;j<n;j++){
                    for(int k=0;k<n;k++) gram[j][k]+=f[j]*f[k];
                    for(int k=0;k<S;k++) gram[j][n+k]+=f[j]*x[start+(i+memory-3)*S+k];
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
        double[][] t=new double[6<<memory][S];
        for(int j=0;j<t.length;j++){
            double[] f=features(j>>memory,j&((1<<memory)-1));
            for(int k=0;k<n;k++) for(int s=0;s<S;s++) t[j][s]+=f[k]*gram[k][n+s];
        }
        return t;
    }
    int next(int branch,int width){
        return (advance(branch>>width,(branch>>(width-1))&1)<<(width-1)) | (branch&((1<<(width-1))-1));
    }

    // Reacquire symbol timing, carrier phase, and gain from each frame marker.
    // Only the 32-bit marker is known. Payload and CRC never enter path scoring.
    byte[] packet(double[] x,int pos,double[][] t,int[] timing){
        double best=-1,scale=1;
        int offset=0;
        for(int delta=timing[0]-8;delta<=timing[0]+8;delta++){
            int base=pos+delta;
            if(base<0 || base+(FRAME+4)*S>=x.length) continue;
            for(int initial=0;initial<6;initial++){
                int phase=initial;
                double dot=0,pp=0,xx=0;
                for(int i=0;i<=32-memory;i++){
                    int bits=(SYNC>>>(32-memory-i))&((1<<memory)-1);
                    double[] pred=t[(phase<<memory)+bits];
                    for(int s=0;s<S;s++){
                        double y=x[base+(i+memory-3)*S+s];
                        dot+=pred[s]*y; pp+=pred[s]*pred[s]; xx+=y*y;
                    }
                    phase=advance(phase,bits>>(memory-1));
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
        // Seed from the known sync prefix at every possible starting phase.
        int[] paths=new int[STATES], survivors=new int[STATES];
        Arrays.fill(costs,Double.POSITIVE_INFINITY);
        int prefix=SYNC>>>(33-memory);
        for(int initial=0;initial<6;initial++){
            int phase=initial;
            for(int j=0;j<memory-1-HISTORY;j++) phase=advance(phase,(SYNC>>>(31-j))&1);
            int state=(phase<<HISTORY)|(prefix&MASK);
            paths[state]=(initial<<(memory-1))|prefix;
            costs[state]=0;
        }
        for(int i=memory-1;i<len;i++){
            int at=pos+offset+(i-2)*S;
            Arrays.fill(tmp,Double.POSITIVE_INFINITY);
            for(int state=0;state<STATES;state++){
                if(!Double.isFinite(costs[state])) continue;
                for(int b=0;b<2;b++){
                    if(i<32 && b!=((SYNC>>>(31-i))&1)) continue;
                    int branch=2*paths[state]+b;
                    double[] pred=t[branch];
                    double cost=costs[state];
                    for(int j=0;j<S;j++){
                        double e=x[at+j]-scale*pred[j];
                        cost+=e*e;
                    }
                    int dest=next(2*state+b,HISTORY+1);
                    if(cost<tmp[dest]){
                        tmp[dest]=cost;
                        back[i][dest]=state;
                        survivors[dest]=next(branch,memory);
                    }
                }
            }
            int[] old=paths; paths=survivors; survivors=old;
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
        return new Burst(pilot).receive(samples, Arrays.copyOfRange(pilot,4,pilot.length), reference);
    }

    String receive(short[] samples,byte[] pilot,byte[] reference){
        // Average fractional sample intervals onto an eight-sample symbol grid.
        double step=48000.0/(baud*S);
        double[] x=new double[(int)(samples.length/step)];
        for(int i=0;i<x.length;i++){
            double lo=i*step, hi=(i+1)*step;
            for(int j=(int)lo;j<hi && j<samples.length;j++)
                x[i]+=samples[j]*(Math.min(hi,j+1)-Math.max(lo,j))/step;
        }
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
