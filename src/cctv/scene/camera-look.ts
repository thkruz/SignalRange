import { Vector2 } from 'three';

/**
 * What a cheap outdoor camera does to the picture: bent lines, color fringes, smeared color, too much sharpening, grain,
 * compression blocks, a dirty dome with rain on it, and at night insects and cobweb in its own infrared light.
 */
export const CAMERA_LOOK = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    /** The camera's own pixels, fewer than the screen's */
    size: { value: new Vector2(960, 540) },
    /** 1 in infrared: black and white */
    mono: { value: 0 },
    /** Which camera: each has its own dirt */
    lens: { value: 1 },
    /** 0 to 1: drops on the dome */
    rain: { value: 0 },
    /** 0 to 1: insects about */
    insects: { value: 0 },
    /** Whether the sun shines on the dome and shows its dirt */
    glare: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: /* glsl */ `uniform sampler2D tDiffuse; uniform float time,mono,lens,rain,insects,glare; uniform vec2 size; varying vec2 vUv;
    const vec3 LUM=vec3(.3,.59,.11);
    float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
    // Drops stay a while, then run off and others come. xy bends the view, z darkens the rim.
    vec3 drops(vec2 uv,float across,float share,float pace){
      vec2 g=uv*vec2(across,across*.5625)+lens*3.7; vec2 id=floor(g); float life=time*pace+hash(id+4.)*9.; float n=floor(life),age=fract(life);
      float r=mix(.10,.36,pow(hash(id+n*1.3),2.)); vec2 at=mix(vec2(r),vec2(1.-r),vec2(hash(id+n*2.1),hash(id*1.7+n)));
      vec2 d=fract(g)-at; d.x*=1.+.25*hash(id+9.); d.y*=1.-.18*smoothstep(0.,-r,d.y); float l=length(d)/r;
      float on=step(1.-rain*share,hash(id+n*3.7+lens))*smoothstep(0.,.02,age)*smoothstep(1.,.96,age);
      return on*vec3(-d/r*l*l*vec2(1.,1.78)*.034,smoothstep(1.,.6,l)*smoothstep(.2,.9,l))*smoothstep(1.,.62,l);
    }
    float thread(vec2 p,vec2 a,vec2 b,float sag){ vec2 v=b-a; float t=clamp(dot(p-a,v)/dot(v,v),0.,1.); vec2 q=a+v*t; q.y-=sag*4.*t*(1.-t); return smoothstep(.0042,.0004,length(p-q)); }
    vec3 look(vec2 p){ return texture2D(tDiffuse,p).rgb; }
    void main(){
      vec2 c=vUv-.5; float r2=dot(c,c); vec2 uv=.5+c*(.905+.18*r2); vec3 wet=vec3(0.);
      if(rain>0.){ wet=drops(vUv,8.,.20,.05)+drops(vUv+.37,19.,.13,.09); uv+=wet.xy; }
      vec2 ca=c*r2*.006*(1.-mono), e=1.15/size;
      vec3 col=vec3(look(uv+ca).r,look(uv).g,look(uv-ca).b);
      vec3 side=look(uv+vec2(e.x,0.))+look(uv-vec2(e.x,0.))+look(uv+vec2(0.,e.y))+look(uv-vec2(0.,e.y));
      float y=dot(col,LUM), soft=dot(side,LUM)*.25;
      // The recorder keeps color at a quarter of the resolution, and it bleeds
      vec2 w=4.2/size; vec3 wide=(side+look(uv+w)+look(uv-w)+look(uv+vec2(w.x,-w.y))+look(uv+vec2(-w.x,w.y)))/8.;
      vec3 tint=wide-dot(wide,LUM);
      // Too close to focus on: a drop smears what is behind it
      float drop=clamp(length(wet.xy)*60.,0.,1.); y=mix(y,dot(wide,LUM),drop);
      y=mix(y,soft,.35); y+=clamp((y-soft)*1.5,-.07,.07);
      col=mix(max(vec3(0.),y+tint*.9)*vec3(.995,1.004,.985),vec3(y)*vec3(.97,1.,.98),mono);
      // Dust and wiped smears on the dome catch the light; specks are far out of focus
      float smear=noise(vUv*vec2(3.1,9.7)+lens*5.3)*noise(vUv*vec2(23.,4.)+lens*2.1); smear=smoothstep(.22,.62,smear);
      col+=smear*(.012+.075*glare+.05*mono)*(1.-y*.6); float specks=0.;
      for(float i=0.;i<7.;i++){ vec2 at=vec2(hash(vec2(i,lens)),hash(vec2(lens,i+3.))); float s=mix(.012,.05,hash(vec2(i+7.,lens*2.)));
        specks+=smoothstep(s,0.,length((vUv-at)*vec2(1.78,1.)))*mix(.03,.11,hash(vec2(i,lens+5.))); }
      col*=1.-specks*(1.-mono*.5); col*=1.-wet.z*.12; col+=drop*.02;
      if(mono>.5){
        vec2 p=vUv*vec2(1.78,1.);
        if(hash(vec2(lens,2.))>.35){ float s=sin(time*.9)*.004+sin(time*2.3)*.0015; float left=step(.5,hash(vec2(lens,6.))); vec2 q=vec2(mix(1.78-p.x,p.x,left),p.y);
          col+=.34*(thread(q,vec2(0.,.80),vec2(.27,1.),.02+s)+.7*thread(q,vec2(0.,.90),vec2(.15,1.),.012-s)+.5*thread(q,vec2(.06,1.),vec2(.12,.84),.004+s)); }
        // Insects close to the lamp are bright, blurred and gone in a blink
        for(float i=0.;i<4.;i++){ float beat=time*(.23+.09*i)+i*7.3+lens; float n=floor(beat),t=fract(beat)*3.; if(t>1.||hash(vec2(n,i))>insects) continue;
          vec2 a=vec2(hash(vec2(n,i+1.))*1.78,hash(vec2(n,i+2.))), b=vec2(hash(vec2(n,i+3.))*1.78,hash(vec2(n,i+4.)));
          vec2 way=normalize(b-a+.001), at=mix(a,b,t)+vec2(sin(t*21.+i),cos(t*17.+n))*.03; vec2 d=p-at; float s=mix(.004,.016,hash(vec2(n,i+5.)));
          col+=.75*exp(-pow(dot(d,way)/(s*3.2),2.)-pow(dot(d,vec2(-way.y,way.x))/s,2.)); }
      }
      col=.018+col*.975;
      // Grain sits in the shadows. Blocks change with each key frame of the recording.
      float dark=1.-smoothstep(0.,.75,y); vec2 cell=floor(vUv*size);
      float grain=hash(cell+fract(time)*61.)-.5+.6*(hash(floor(cell*.5)+fract(time*1.3)*37.)-.5);
      col+=grain*mix(.012+.022*dark,.038+.040*dark,mono);
      col+=(hash(floor(cell/8.)+floor(time*2.)*3.1)-.5)*mix(.007,.016,mono)*(.35+dark);
      col*=1.-mix(.42,.9,mono)*r2;
      gl_FragColor=vec4(col,1.);
    }`,
};
