import { Mesh, PlaneGeometry, ShaderMaterial, type Texture, Vector2, Vector3, Vector4 } from 'three';
import { GLASS } from './window-view';

/** Brightness of the yard as light, against what its own film is given */
const YARD_GAIN = '1.3';

/**
 * The yard behind the glass. The yard is drawn into a picture of its own, from the same eye, and this pane shows the
 * part of it that lies behind the pane. The picture gets the yard camera's film curve here, and the reverse of the
 * room's curve, which the finished picture is given later: outside looks the same from both sides of the wall.
 */
export class WindowPane {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;

  constructor() {
    const { left, right, low, high, z } = GLASS;
    const material = new ShaderMaterial({
      uniforms: {
        yard: { value: null },
        size: { value: new Vector2(1, 1) },
        /** The part of the picture that was drawn, 0 to 1 */
        drawn: { value: new Vector4(0, 0, 1, 1) },
        exposure: { value: 1 },
        rain: { value: 0 },
        time: { value: 0 },
        /** One color for the whole view, for the reflections in the room */
        flat_: { value: new Vector3() },
        isFlat: { value: 0 },
        /** 1 where the picture of the room goes through film.ts: the yard then comes in as light, and one film sees both */
        isLight: { value: 0 },
      },
      toneMapped: false,
      vertexShader: 'varying vec2 at; void main(){ at=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: /* glsl */ `
        #include <common>
        #include <tonemapping_pars_fragment>
        uniform sampler2D yard; uniform vec2 size; uniform vec4 drawn; uniform float exposure,rain,time,isFlat,isLight; uniform vec3 flat_; varying vec2 at;
        float chance(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
        // Drops that sit, and drops that run down; xy bends the view, z darkens the rim
        vec3 drops(vec2 p,float cell,float share,float pace){
          vec2 q=p/cell; float column=chance(vec2(floor(q.x),7.)); q.y+=time*pace*(.4+column);
          vec2 id=floor(q),f=fract(q)-.5; float n=chance(id);
          f-=(vec2(chance(id+3.1),chance(id+8.3))-.5)*.5;
          float r=(.12+.2*chance(id+5.7))*step(1.-share*rain,n);
          if(r<=0.) return vec3(0.);
          f.y*=.8+.2*step(0.,f.y); float d=length(f)/r;
          return d<1.?vec3(-f/r*d*.05,smoothstep(.55,1.,d)):vec3(0.);
        }
        vec3 unNeutral(vec3 c){
          float peak=max(c.r,max(c.g,c.b));
          if(peak>.76){ float np=min(peak,.985); c*=np/peak; float p=.0576/(1.-np)-.24+.76; c*=p/np; }
          float y=min(c.r,min(c.g,c.b)); float x=y<.04?sqrt(max(y,0.)/6.25):y+.04;
          return c+(x-y);
        }
        void main(){
          if(isFlat>.5){ gl_FragColor=vec4(flat_,1.); return; }
          vec3 wet=vec3(0.);
          if(rain>0.) wet=drops(at,.011,.34,0.)+drops(at+.37,.024,.2,.02)+drops(at*vec2(1.,.45)+.71,.03,.1,1.7);
          vec2 uv=clamp(gl_FragCoord.xy/size+wet.xy,drawn.xy,drawn.zw);
          vec3 light=texture2D(yard,uv).rgb*exposure;
          if(isLight>.5){ gl_FragColor=vec4(min(light*${YARD_GAIN}*(1.-.35*wet.z),vec3(12.)),1.); return; }
          vec3 c=ACESFilmicToneMapping(light)*(1.-.35*wet.z);
          gl_FragColor=vec4(unNeutral(c),1.);
        }`,
    });
    this.mesh = new Mesh(new PlaneGeometry(right - left, high - low).translate((left + right) / 2, (low + high) / 2, 0), material);
    // Seen from inside the room, so the plane is turned round
    this.mesh.geometry.rotateY(Math.PI).translate(left + right, 0, 0);
    this.mesh.position.z = z + 0.012;
  }

  set(yard: Texture, exposure: number, width: number, height: number, { x, y, width: w, height: h }: { x: number; y: number; width: number; height: number }): void {
    const { uniforms } = this.mesh.material;
    uniforms.yard.value = yard;
    uniforms.exposure.value = exposure;
    uniforms.size.value.set(width, height);
    uniforms.drawn.value.set((x + 1) / width, (y + 1) / height, (x + w - 1) / width, (y + h - 1) / height);
  }
}
