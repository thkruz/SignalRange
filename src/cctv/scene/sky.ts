import {
  BackSide,
  Color,
  HalfFloatType,
  LinearFilter,
  MathUtils,
  Matrix3,
  Mesh,
  PerspectiveCamera,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import type { CctvConditions } from '../cctv-conditions';
import type { CctvSite } from '../cctv-sites';
import { deviceIsFree, type Pace, prepare } from '../indoor/prepare';
import type { SkyPoint } from '../sky-position';
import { Atmosphere } from './atmosphere';

/** Moonlight next to sunlight, as the camera's night mode shows it. Really it is 400,000 times weaker. */
const MOONLIGHT = 0.045;
const NIGHT_FLOOR = 0.013;
/** The sky is worked out again once the sun or moon has moved this far, degrees: about a minute */
const STEP_DEG = 0.25;

/** Direction toward a point of the sky: x east, y up, z south */
export function toDirection({ azimuth, elevation }: SkyPoint, out = new Vector3()): Vector3 {
  const [az, el] = [MathUtils.degToRad(azimuth), MathUtils.degToRad(elevation)];

  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

const FRAGMENT = /* glsl */ `varying vec3 d;
  uniform sampler2D table,clouds,landColor,landShape;
  uniform vec3 source,direct,high,ambient,horizon,sunDir,moonDir,ground; uniform mat3 stars;
  uniform float disk,cover,overcast,fog,snow,wet,time,wind,sea,night,moonLit,haze;
  const float PI=3.14159265;
  float h31(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  float h21(vec2 p){ vec3 q=fract(p.xyx*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
  float round_(vec3 n){ return atan(n.z,n.x)/(2.*PI)+.5; }
  vec3 air(vec3 n){
    float up=max(n.y,0.), el=asin(min(up,1.))/(PI*.5);
    float away=acos(clamp(dot(normalize(n.xz+1e-5),normalize(source.xz+1e-5)),-1.,1.))/PI;
    vec3 c=texture2D(table,vec2(away,sqrt(el))).rgb;
    // Haze glows round the sun
    float t=dot(n,source); float g=.78; float halo=(1.-g*g)/pow(1.+g*g-2.*g*t,1.5);
    return c+direct*halo*.0035*(1.+3.*exp(-up*9.));
  }
  vec3 cloudy(vec3 n,vec3 c,out float hidden){
    float el=asin(clamp(n.y,0.,1.))/(PI*.5); vec2 uv=vec2(round_(n)+time*.00002*(1.+wind*.3),el);
    vec3 m=texture2D(clouds,uv).rgb;
    // Fine noise frays the edges, which the map alone would draw as if cut with scissors
    float fray=noise(uv*vec2(620.,210.))*.6+noise(uv*vec2(1700.,560.))*.4;
    float thick=smoothstep(mix(.70,.0,cover),mix(1.05,.95,cover),m.r+(fray-.5)*.34*smoothstep(.0,.25,m.r))*smoothstep(0.,.05,el);
    float edge=pow(max(dot(n,source),0.),10.)*(1.-thick);
    vec3 lit=high*(.10+.24*m.g+edge*.35)+ambient*(.55+.35*m.g);
    // Far clouds sink into the haze
    c=mix(c,mix(horizon,lit,smoothstep(0.,.22,el)*.75+.25),thick);
    float lum=dot(ambient,vec3(.3,.59,.11));
    vec3 gray=lum*vec3(.93,.98,1.04)*(.55+.45*n.y)*mix(.72,1.18,m.b);
    hidden=max(thick,smoothstep(.2,.75,overcast));
    return mix(c,gray,smoothstep(0.,.95,overcast));
  }
  float swell(vec2 p){ float t=time*.55; float a=0.;
    a+=noise(p*.055+t*vec2(.10,.05)); a+=.5*noise(p*.14-t*vec2(.12,-.16)); a+=.25*noise(p*.41+t*vec2(.33,.21)); return a; }
  vec3 water(vec3 n){
    float dist=sea/max(-n.y,.0006); vec2 p=n.xz*dist; float e=.35+dist*.004;
    float fade=1./(1.+dist*.0022); float rough=.35+.05*wind;
    vec2 slope=vec2(swell(p+vec2(e,0.))-swell(p-vec2(e,0.)),swell(p+vec2(0.,e))-swell(p-vec2(0.,e)))/(2.*e)*rough*2.6*fade;
    vec3 w=normalize(vec3(-slope.x,1.,-slope.y)); vec3 r=reflect(n,w); r.y=abs(r.y)+.02; r=normalize(r);
    float f=.02+.98*pow(1.-max(dot(-n,w),0.),5.); f=mix(f,min(f,.55),fade); float h_;
    vec3 c=mix(ambient*vec3(.10,.19,.20)+direct*max(source.y,0.)*vec3(.006,.013,.013),cloudy(r,air(r),h_),f);
    c+=direct*pow(max(dot(r,source),0.),mix(60.,260.,fade))*1.6*(1.-overcast)*(1.-h_*.8);
    float gust=noise(p*.018+time*.02); float crest=smoothstep(mix(1.45,.95,clamp(wind/22.,0.,1.)),1.6,swell(p*vec2(1.,1.7))+gust*.35);
    c=mix(c,ambient*.9+direct*.12,crest*.7*smoothstep(4.,12.,wind));
    return mix(c,horizon,1.-exp(-dist*haze));
  }
  void main(){
    vec3 n=normalize(d); float hidden=0.; vec3 up=vec3(n.x,max(n.y,0.),n.z); up=normalize(up);
    vec3 clear=air(up);
    if(night>0.&&n.y>0.){
      vec3 q=stars*n*92.; vec3 cell=floor(q); float pick=h31(cell);
      vec3 at=cell+.25+.5*vec3(h31(cell+7.1),h31(cell+3.7),h31(cell+1.9));
      float bright=pow(fract(pick*91.7),7.); clear+=night*step(.90,pick)*(.05+1.1*bright)*smoothstep(.16,.03,length(q-at))*smoothstep(0.,.25,n.y)*2.6;
    }
    if(disk>0.){
      float a=acos(clamp(dot(n,moonDir),-1.,1.)); float size=.0056;
      if(a<size){ vec3 x=normalize(cross(vec3(0,1,0),moonDir)),y=cross(moonDir,x); vec2 p=vec2(dot(n,x),dot(n,y))/size;
        vec3 face=normalize(p.x*x+p.y*y-moonDir*sqrt(max(0.,1.-dot(p,p))));
        clear+=smoothstep(-.02,.12,dot(face,sunDir))*(.8+.2*noise(p*3.+5.))*mix(.30,1.1,night)*smoothstep(-.01,.03,n.y); }
      float s=acos(clamp(dot(n,sunDir),-1.,1.)); if(night<=0.) clear+=direct*18.*smoothstep(.0058,.0046,s);
    }
    vec3 c=cloudy(up,clear,hidden);
    if(n.y<0.) c=sea>0.?water(n):ground*(ambient+direct*max(source.y,0.)*.31);
    // Land all the way round: unlit colors, lit here by the same sun as the yard
    float el=degrees(asin(clamp(n.y,-1.,1.)));
    if(el>-13.9&&el<31.9){
      vec2 uv=vec2(round_(n),(el+14.)/46.); vec4 land=texture2D(landColor,uv);
      if(land.a>.01){
        vec3 s=texture2D(landShape,uv).rgb; vec2 lean=s.rg*2.-1.; vec3 flat_=normalize(vec3(n.x,0.,n.z));
        vec3 face=normalize(vec3(-flat_.z,0.,flat_.x)*lean.x+vec3(0,1,0)*lean.y-flat_*sqrt(max(.02,1.-dot(lean,lean))));
        float dist=30.*pow(533.3,s.b);
        vec3 color=mix(land.rgb,vec3(.80,.83,.88),snow*smoothstep(.25,.80,lean.y+(noise(uv*vec2(5200.,660.))-.5)*.5)*.95);
        color*=1.-.3*wet*(1.-snow);
        float shade=mix(1.,.55+.45*noise(n.xz/max(abs(n.y),.03)*.6+time*.01),cover*.6*step(.5,s.b));
        // Needles and grass let some light through, so what stands against the sun is not black
        vec3 lit=color*(direct*(max(dot(face,source),0.)+.22*max(source.y,0.))*.3183*shade*(1.-.96*overcast)*(1.-fog)+ambient*(.72+.28*face.y)*(1.-.35*overcast));
        float veil=1.-exp(-dist*haze);
        c=mix(c,mix(lit,horizon,veil),land.a);
      }
    }
    float reach=n.y<0.?min(sea>0.?sea:4.,40.)/max(-n.y,.002):2500.;
    c=mix(c,ambient*vec3(.97,1.,1.03)*.95,fog>0.?max(1.-exp(-pow(min(reach,2500.)*fog*.045,2.)),0.)*smoothstep(1.4,.15,n.y+(1.-fog)*.9):0.);
    gl_FragColor=vec4(c,1.);
  }`;

/** Sky, sea and far land, seen as if endlessly far away, for any time and weather. Also makes the light it throws on the yard. */
export class Sky {
  readonly mesh: Mesh<SphereGeometry, ShaderMaterial>;
  readonly atmosphere = new Atmosphere();
  /** Toward the sun by day and the moon by night */
  readonly source = new Vector3(0, 1, 0);
  /** Light from all round, gray under cloud: the color of fog */
  readonly air = new Vector3();
  private readonly pmrem_: PMREMGenerator;
  private readonly around_ = new Scene();
  private environment_: WebGLRenderTarget | null = null;
  private shown_: { light: SkyPoint; look: string } | null = null;

  constructor(
    private readonly renderer_: WebGLRenderer,
    private readonly site_: CctvSite,
    maps: { clouds: Texture; landColor: Texture; landShape: Texture }
  ) {
    for (const t of Object.values(maps)) {
      t.wrapS = RepeatWrapping;
      t.generateMipmaps = false;
      t.minFilter = LinearFilter;
    }
    const uniforms: Record<string, { value: unknown }> = {
      table: { value: this.atmosphere.table },
      source: { value: this.source },
      direct: { value: new Vector3() },
      high: { value: new Vector3() },
      ambient: { value: this.air },
      horizon: { value: new Vector3() },
      sunDir: { value: new Vector3() },
      moonDir: { value: new Vector3() },
      ground: { value: new Color(...site_.ground.far) },
      stars: { value: new Matrix3() },
      sea: { value: site_.sea ?? 0 },
    };
    for (const [name, value] of Object.entries(maps)) uniforms[name] = { value };
    for (const name of ['disk', 'cover', 'overcast', 'fog', 'snow', 'wet', 'time', 'wind', 'night', 'moonLit', 'haze']) uniforms[name] = { value: 0 };
    const material = new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms,
      vertexShader: 'varying vec3 d; void main(){ d=position; vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.); gl_Position=p.xyww; }',
      fragmentShader: FRAGMENT,
    });
    this.mesh = new Mesh(new SphereGeometry(90, 48, 32), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.around_.add(new Mesh(this.mesh.geometry, material));
    this.around_.children[0].frustumCulled = false;
    this.pmrem_ = new PMREMGenerator(renderer_);
  }

  /** Builds what the first `update` needs. Without this the page stands still for most of a second. */
  async getReady(pace: Pace): Promise<void> {
    const like = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
    await prepare(this.renderer_, this.around_, new PerspectiveCamera(), this.around_, like, pace);
    like.dispose();
    await deviceIsFree(this.renderer_);
    this.pmrem_.fromScene(new Scene()).dispose();
    await deviceIsFree(this.renderer_);
  }

  get environment(): Texture | null {
    return this.environment_?.texture ?? null;
  }

  tick(dt: number): void {
    this.mesh.material.uniforms.time.value += dt;
  }

  /** Returns true when the light changed, so shadows and reflections are new */
  update(c: CctvConditions): boolean {
    const u = this.mesh.material.uniforms;
    const light = c.isInfrared ? c.moon : c.sun;
    toDirection(c.sun, u.sunDir.value as Vector3);
    toDirection(c.moon, u.moonDir.value as Vector3);
    this.turnStars_(u.stars.value as Matrix3, c.sidereal);
    u.wind.value = c.windMps;
    u.cover.value = c.clouds;
    const look = [c.isInfrared, c.clouds.toFixed(1), c.overcast.toFixed(2), c.fog.toFixed(2), c.snowCover.toFixed(1), c.wet.toFixed(1)].join();
    const last = this.shown_;
    const turned = last ? Math.abs(last.light.elevation - light.elevation) + Math.abs(((last.light.azimuth - light.azimuth + 540) % 360) - 180) * 0.5 : 90;
    if (last && last.look === look && turned < STEP_DEG) return false;
    this.shown_ = { light: { ...light }, look };

    toDirection(light, this.source);
    if (c.isInfrared) this.atmosphere.update(light, light.elevation > -1 ? MOONLIGHT * c.moonLit ** 1.5 : 0, false, NIGHT_FLOOR);
    else this.atmosphere.update(light, 1, true, 0);
    const { direct, high, ambient, horizon } = this.atmosphere;
    (u.direct.value as Vector3).copy(direct);
    (u.high.value as Vector3).copy(high);
    // Under cloud the sun's light comes from the whole sky, without color
    const mix = (v: Vector3): number => v.x * 0.3 + v.y * 0.59 + v.z * 0.11;
    const gray = mix(ambient) + 0.12 * mix(direct) * Math.max(0, this.source.y);
    this.air.copy(ambient).lerp(new Vector3(gray * 0.97, gray, gray * 1.04), Math.min(1, c.overcast * 1.2));
    (u.horizon.value as Vector3).copy(horizon).lerp(this.air, c.overcast);
    u.overcast.value = c.overcast;
    u.fog.value = c.fog;
    u.snow.value = c.snowCover;
    u.wet.value = c.wet;
    u.night.value = c.isInfrared ? 0.3 : 0;
    u.moonLit.value = c.moonLit;
    // Clear air lets you see some 60 km; rain and snow a few
    u.haze.value = 1 / 26_000 + c.intensity / 2600 + c.overcast / 30_000;
    // The disk itself would only make sparkling noise in the reflections; the sun lamp stands in for it
    u.disk.value = 0;
    const old = this.environment_;
    this.environment_ = this.pmrem_.fromScene(this.around_, 0, 0.1, 200);
    old?.dispose();
    u.disk.value = 1;

    return true;
  }

  dispose(): void {
    this.environment_?.dispose();
    this.pmrem_.dispose();
    this.atmosphere.table.dispose();
  }

  /** From yard directions to directions fixed among the stars */
  private turnStars_(out: Matrix3, sidereal: number): void {
    const [lat, time] = [MathUtils.degToRad(this.site_.latitude), MathUtils.degToRad(sidereal)];
    const [sl, cl, st, ct] = [Math.sin(lat), Math.cos(lat), Math.sin(time), Math.cos(time)];
    // Rows: vernal equinox, 90 degrees east of it, celestial pole. Columns: east, up, south.
    out.set(-st, cl * ct, sl * ct, ct, cl * st, sl * st, 0, sl, -cl);
  }
}
