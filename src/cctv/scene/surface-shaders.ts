import { type MeshStandardMaterial, ShaderChunk, MeshStandardMaterial as Standard, type Texture, Vector2, Vector4 } from 'three';
import type { CctvSite } from '../cctv-sites';
import { CLOUD_SHADE_GLSL, type PassingClouds } from './passing-clouds';

/** Values the shaders share; change `.value` and every material follows */
export interface SharedUniforms {
  wind: { value: number };
  snow: { value: number };
  /** 0 dry to 1 soaked */
  wet: { value: number };
  /** 0 to 1: rime and glaze */
  ice: { value: number };
}

/** Meters covered by yard_ao.webp */
const SHADE = 72;
const num = (n: number): string => n.toFixed(2);

const NOISE = /* glsl */ `
  float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
  float fbm(vec2 p){ return .5*vnoise(p)+.25*vnoise(p*2.07+3.1)+.13*vnoise(p*4.3+7.7)+.07*vnoise(p*8.9+1.3); }`;

const clouded = new WeakSet<MeshStandardMaterial>();

/** Clouds that pass before the sun dim it, place by place. Call this last: it keeps what the material's shader already does. */
export function addCloudShade(material: MeshStandardMaterial, clouds: PassingClouds): void {
  if (clouded.has(material)) return;
  clouded.add(material);
  const before = material.onBeforeCompile;
  const key = Object.hasOwn(material, 'customProgramCacheKey') ? material.customProgramCacheKey() : 'plain';
  const sunlight = 'getDirectionalLightInfo( directionalLight, directLight );';
  material.onBeforeCompile = (s, renderer) => {
    before.call(material, s, renderer);
    Object.assign(s.uniforms, { cloudMap: clouds.map, cloudAt: clouds.at });
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${CLOUD_SHADE_GLSL}`)
      .replace('#include <lights_fragment_begin>', ShaderChunk.lights_fragment_begin.replace(sunlight, `${sunlight} directLight.color*=cloudShade(vViewPosition);`));
  };
  material.customProgramCacheKey = () => `${key}|clouds`;
}

/**
 * Dirt, runs and tone changes on top of the tiled textures; `splash` is mud thrown up from the ground. Rain darkens it,
 * ice coats it and snow lies on what faces up. What differs between materials is in uniforms, so that they share one
 * program; `isClean` leaves a material as it is and only lets it share.
 */
export function addWeathering(
  material: MeshStandardMaterial,
  shared: SharedUniforms,
  { runs = 0.12, tone = 0.1, bump = 0, holdsSnow = false, splash = 0, isClean = false } = {}
): void {
  const weather = { value: new Vector4(runs, tone, bump, splash) };
  const weatherOn = { value: new Vector2(isClean ? 0 : 1, holdsSnow ? 1 : 0) };
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { snow: shared.snow, wet: shared.wet, ice: shared.ice, weather, weatherOn });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
        vObj=position; vObjN=normal;
        #ifdef USE_INSTANCING
          vObj=(instanceMatrix*vec4(position,1.)).xyz; vObjN=mat3(instanceMatrix)*normal;
        #endif`
    );
    const bumps = `if(weatherOn.x*weather.z>0.){ vec3 q=vObj*3.1; float a=fbm(q.xy+q.z); vec2 g=vec2(dFdx(a),dFdy(a)); normal=normalize(normal-vec3(g*weather.z,0.)); }`;
    const settle =
      'if(weatherOn.y>0.) lay=snow*smoothstep(.55,.85,normalize(vObjN).y+(fbm(vObj.xz*2.3)-.5)*.35)*smoothstep(.33,.47,fbm(vObj.xz*.8+5.)+.14*fbm(vObj.xz*6.)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.89,.93),lay);';
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      varying vec3 vObj; varying vec3 vObjN; uniform float snow,wet,ice; uniform vec4 weather; uniform vec2 weatherOn; ${NOISE}
      float grime(){ vec3 n=abs(vObjN); vec2 p=n.x>n.z?vObj.zy:vObj.xy; if(n.y>.7) p=vObj.xz;
        float run=n.y>.7?.5:fbm(vec2(p.x*9.,p.y*.55));
        return weather.y*(fbm(p*1.3)-.48)*2. + weather.x*smoothstep(.46,.78,run); }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float dirt=0.,rime=0.,feather=0.,lay=0.;
        if(weatherOn.x>0.){
        dirt=grime(); diffuseColor.rgb*=mix(vec3(1.),vec3(.78,.74,.66),clamp(dirt*2.2,-.25,1.));
        if(weather.w>0.){ float mud=weather.w*smoothstep(.62,.0,vObj.y+.12+(fbm(vObj.xz*5.+vObj.y*3.)-.47)*.75); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.115,.092,.068),mud); dirt+=mud*.5; }
        rime=ice*smoothstep(.62-.45*ice,.80-.35*ice,fbm(vObj.xy*2.1+vObj.z*1.7)+.25*fbm(vObj.zy*11.));
        // Clear glaze looks blue-gray, with white rime in feathers across it
        feather=smoothstep(.30,.72,.5*fbm(vec2(vObj.x*9.+vObj.z*6.,vObj.y*3.))+.5*fbm(vObj.xy*31.+vObj.z*23.));
        vec3 iceColor=mix(vec3(.50,.60,.68),vec3(.95,.98,1.),feather);
        diffuseColor.rgb*=1.-.36*wet*roughness*(1.-metalness); diffuseColor.rgb=mix(diffuseColor.rgb,iceColor,rime*.72);
        ${settle}
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>\nif(weatherOn.x>0.){ roughnessFactor=clamp(roughnessFactor+dirt*.9,.12,1.)*(1.-.5*wet); roughnessFactor=mix(roughnessFactor,mix(.12,.75,feather),rime*.9); roughnessFactor=mix(roughnessFactor,.9,lay); }`
      )
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nmetalnessFactor*=1.-rime*.8; metalnessFactor*=1.-lay;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${bumps}`);
  };
  material.customProgramCacheKey = () => 'weathering';
}

/** Leaves that bend with the wind; only for instanced plants */
export function addWind(material: MeshStandardMaterial, shared: SharedUniforms): void {
  material.onBeforeCompile = (s) => {
    s.uniforms.wind = shared.wind;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float wind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
        float ph=instanceMatrix[3].x*.6+instanceMatrix[3].z*.4; float bend=position.y*position.y*1.6;
        transformed.x+=bend*(sin(wind*1.7+ph)+.5*sin(wind*4.1+ph*3.)); transformed.z+=bend*.6*sin(wind*2.3+ph*1.7);`
    );
  };
  material.customProgramCacheKey = () => 'wind';
}

export type GroundTextures = Record<'gravel' | 'gravelNormal' | 'dirt' | 'dirtNormal' | 'grass' | 'grassNormal' | 'shade', Texture>;

/** Distance in meters from the middle of the way that leads to the parking bay */
function wayDistance(way: CctvSite['parking']['way']): string {
  const legs = way.slice(1).map((b, i) => {
    const a = way[i];
    return `leg(vG,vec2(${num(a[0])},${num(-a[1])}),vec2(${num(b[0])},${num(-b[1])}))`;
  });

  return legs.reduce((all, leg) => `min(${all},${leg})`, '99.');
}

/** Gravel yard, dirt wear, access track and rough grass blended from scans in one material, with plowed snow in winter */
export function groundMaterial(t: GroundTextures, { yard, ground, parking, vehicles }: CctvSite, shared: SharedUniforms): MeshStandardMaterial {
  const gate = -yard.gateNorth;
  const [near, far] = ground.fade;
  const [tintA, tintB] = ground.tint.map((c) => `vec3(${c.map(num).join()})`);
  const mid = { x: (yard.west + yard.east) / 2, z: -(yard.south + yard.north) / 2 };
  const shadeAt = ground.shadeAt ?? { east: mid.x, north: -mid.z };
  const half = { x: (yard.east - yard.west) / 2, z: (yard.north - yard.south) / 2 };
  // Engines drip where cars stand day after day
  const drips = vehicles.map(({ east, north, turn = 0, nose }, i) => {
    const [x, z] = [east - Math.sin(turn) * nose * 0.6, -north - Math.cos(turn) * nose * 0.6];
    return `oil+=smoothstep(.62,.05,length((vG-vec2(${num(x)},${num(z)}))*vec2(1.,.8))+(fbm(vG*3.7+${i}.)-.47)*1.5)*.8+.6*smoothstep(.30,.02,length(vG-vec2(${num(x + 0.55)},${num(z + 1.3)}))+(fbm(vG*5.+${i}.)-.47)*.6);`;
  });
  const m = new Standard({ roughness: 0.96, transparent: true, normalMap: t.gravelNormal, normalScale: new Vector2(1.1, 1.1) });
  m.onBeforeCompile = (s) => {
    for (const [name, value] of Object.entries(t)) s.uniforms[name] = { value };
    Object.assign(s.uniforms, { snow: shared.snow, wet: shared.wet, time: shared.wind });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vG;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvG=vec2(position.x+${num(mid.x)},-position.y+${num(mid.z)});`);
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
      varying vec2 vG; uniform float snow,wet,time; uniform sampler2D gravel,gravelNormal,dirt,dirtNormal,grass,grassNormal,shade; ${NOISE}
      float wG,wD,wT,wS,wP,wB,oil; vec2 mid; mat2 turn=mat2(.809,.588,-.588,.809);
      vec3 two(sampler2D s,vec2 p,float size,float k){ return mix(texture2D(s,p/size).rgb,texture2D(s,turn*p/(size*1.37)+.37).rgb,k); }
      float leg(vec2 p,vec2 a,vec2 b){ vec2 v=b-a; return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.,1.)); }
      float ruts(float d,float wide){ return smoothstep(.36,.12,abs(d-wide))+.25*smoothstep(1.6,.6,d); }
      void weights(){
        mid=vG-vec2(${num(mid.x)},${num(mid.z)}); float edge=max(abs(mid.x)-${num(half.x)},abs(mid.y)-${num(half.z)})-.5+(fbm(vG*.9)-.47)*2.2;
        float road=abs(vG.y-${num(-yard.gateNorth)})-3.1+(fbm(vG*1.1+9.)-.47)*1.6; if(vG.x<${num(yard.east - 4)}) road=9.;
        wG=smoothstep(-.25,.35,min(edge,road));
        float n=fbm(vG*.16+4.);
        wD=smoothstep(.47,.66,n)*.75+.5*smoothstep(1.8,0.,-edge)*(1.-wG);
        // Wheel tracks: in from the gate, past the antenna, round to the shelter
        float path=vG.x>-2.?vG.y-${num(gate)}-2.1*smoothstep(10.,1.,vG.x):length(vG-vec2(-2.,${num(gate + 2.1 - ground.trackRadius)}))-${num(ground.trackRadius)};
        if(vG.x<-2.&&vG.y<${num(-gate)}) path=9.;
        wT=(smoothstep(.36,.12,abs(abs(path)-.85))+.25*smoothstep(1.6,.6,abs(path)))*(.55+.7*fbm(vG*.7));
        float bend=(fbm(vG*.24+2.)-.47)*1.6;
        wT=max(wT,ruts(${wayDistance(parking.way)}+bend*.4,.85)*(.35+.9*fbm(vG*.6+3.)));
        // Older ruts, from turning round and from days when somebody cut the corner
        wT=max(wT,.55*ruts(abs(length(vG-vec2(${num(parking.east + 5)},${num(-parking.north + parking.depth / 2 + 5)}))-6.2+bend),.80)*smoothstep(.42,.62,fbm(vG*.19+17.)));
        wT=max(wT,.45*ruts(abs(dot(vG-mid*.2,vec2(.42,.91))+3.+bend*2.),.85)*smoothstep(.45,.62,fbm(vG*.13+41.)))*(1.-wG);
        // The parking bay: gravel pressed flat and gray, with drips
        vec2 b=abs(vG-vec2(${num(parking.east)},${num(-parking.north)}))-vec2(${num(parking.width / 2)},${num(parking.depth / 2)});
        wB=smoothstep(.5,-.5,max(b.x,b.y)+(fbm(vG*1.3+6.)-.47)*2.)*(1.-wG); oil=0.; ${drips.join('\n')}
        oil=clamp(oil,0.,1.)*wB;
        // Snow lies deep outside the fence. The yard is plowed: patches, with the wheel tracks bare
        float patches=smoothstep(.47,.60,fbm(vG*.42+11.)+.20*(fbm(vG*3.1+2.)-.47)+.10*(vnoise(vG*13.)-.5)+.13*smoothstep(3.,0.,-edge))*(1.-.85*clamp(wT,0.,1.))*(1.-.45*wB);
        wS=clamp(snow*max(wG,patches*.92),0.,1.);
        // Water stands in the hollows, first in the wheel tracks
        wP=smoothstep(.40,1.,wet)*smoothstep(.53,.60,fbm(vG*.37+31.)+.10*clamp(wT,0.,1.)+.06*vnoise(vG*2.3))*(1.-wG)*(1.-wS);
      }`
      )
      .replace(
        '#include <map_fragment>',
        `weights(); float k=smoothstep(.35,.62,vnoise(vG*.45));
        vec3 cg=two(gravel,vG,2.2,k); float lum=dot(cg,vec3(.33));
        cg=mix(vec3(lum),cg,.8); cg=(cg-.30)*1.35+.30; cg=max(cg,0.)*vec3(1.02,.97,.89)*.50;
        vec3 cd=two(dirt,vG,3.1,k)*vec3(1.,.95,.86)*.55;
        vec3 cy=mix(cg,cd,clamp(wD,0.,1.)); cy=mix(cy,cd*.74+cg*.14,clamp(wT*.75,0.,.7)); cy*=1.-.3*snow;
        // No two loads of gravel are alike: fresh and old patches, damp hollows, a fine mottle
        cy*=mix(.80,1.16,smoothstep(.36,.62,fbm(vG*.13+50.)))*(.86+.30*fbm(vG*1.9+8.)); cy=mix(cy,cy*vec3(1.10,.98,.84),smoothstep(.45,.65,fbm(vG*.21+70.))*.7);
        cy=mix(cy,cg*vec3(.80,.82,.86),wB*.75); cy*=1.-.72*oil;
        vec3 cs=two(grass,vG,2.6,k); cs=mix(vec3(dot(cs,vec3(.33))),cs,.75)*mix(${tintA},${tintB},fbm(vG*.21));
        diffuseColor.rgb=mix(cy,cs,wG)*(.78+.46*fbm(vG*.33+20.)); diffuseColor.rgb*=1.-.38*wet; diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*.42,wP);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.80,.83,.88)*(.70+.24*fbm(vG*1.7)+.34*fbm(vG*vec2(.10,.23)+3.)),wS);
        // Stubble shows through in the field
        diffuseColor.rgb=mix(diffuseColor.rgb,cs*.9,snow*wG*.55*smoothstep(.54,.70,fbm(vG*.33+7.)+.3*(vnoise(vG*5.)-.5)));
        diffuseColor.a=1.-smoothstep(${num(near)},${num(far)},length(mid*vec2(${num(Math.min(1, half.z / half.x + 0.13))},${num(Math.min(1, half.x / half.z + 0.13))}))+(fbm(vG*.12)-.5)*${num((far - near) * 0.36)});`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 ng=two(gravelNormal,vG,2.2,k)*2.-1.; vec3 nd=two(dirtNormal,vG,3.1,k)*2.-1.; vec3 ns=two(grassNormal,vG,2.6,k)*2.-1.;
        vec3 nn=mix(mix(ng,nd,clamp(wD*.7+wT*.7,0.,1.)),ns,wG); nn.xy*=normalScale*(1.-.8*wS);
        // The ground is not a table top: low swells and ruts that lean in low sun
        float h0=fbm(vG*.31+13.)*1.5+fbm(vG*1.1+5.)*.35-.10*clamp(wT,0.,1.); nn.xy-=clamp(vec2(dFdx(h0),-dFdy(h0))/max(vec2(1e-4),vec2(length(dFdx(vG)),length(dFdy(vG)))),-1.,1.)*.32;
        vec2 cell=fract(vG*3.)-.5; float beat=fract(time*.9+h21(floor(vG*3.))*7.); float ring=length(cell)-beat*.5;
        vec2 drop=cell/max(length(cell),.02)*sin(ring*60.)*smoothstep(.06,0.,abs(ring))*(1.-beat)*.10*step(.6,wet);
        nn=mix(nn,vec3(drop,1.),wP);
        normal=normalize(tbn*nn);`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(mix(mix(roughnessFactor,.45,oil),.62,wet*(1.-wS)),.05,wP);')
      .replace(
        '#include <aomap_fragment>',
        `vec2 baked=vG-vec2(${num(shadeAt.east)},${num(-shadeAt.north)}); float yard=texture2D(shade,vec2(baked.x,-baked.y)/${num(SHADE)}+.5).r; if(max(abs(baked.x),abs(baked.y))>${num(SHADE / 2 - 0.2)}) yard=1.;
        reflectedLight.indirectDiffuse*=yard; reflectedLight.directDiffuse*=mix(1.,yard,.35);`
      );
  };

  return m;
}
