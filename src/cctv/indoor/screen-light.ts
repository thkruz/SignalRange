import { HalfFloatType, Matrix4, type PerspectiveCamera, ShaderMaterial, type Texture, Vector2, type WebGLRenderer, WebGLRenderTarget } from 'three';
import type { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import type { SteadyPass } from './steady-pass';

/** The noise of the shade, and of what smooths it, is the same in every picture, so the mean of many would keep it. This moves it on with each. */
export function moveNoise(shade: GTAOPass): (beat: number) => void {
  const still = 'vUv * resolution / noiseResolution';
  const shakes = [shade.gtaoMaterial, shade.pdMaterial].map((m) => {
    if (!m.fragmentShader.includes(still)) throw new Error('the shade of three has changed');
    const shake = { value: new Vector2() };
    m.uniforms.shake = shake;
    m.fragmentShader = `uniform vec2 shake;\n${m.fragmentShader.replace(still, `${still} + shake`)}`;

    return shake.value;
  });

  return (beat) => {
    shakes[0].set((beat % 5) / 5, (Math.floor(beat / 5) % 5) / 5);
    shakes[1].set(((beat * 29) % 64) / 64, ((beat * 47) % 64) / 64);
  };
}

/** Longest way to something that a surface mirrors, meters */
const REACH = 3.2;
const STEPS = 26;
const FIRST = 0.012;
const GROWTH = (REACH / FIRST) ** (1 / STEPS);

interface Measured {
  depth: Texture;
  normal: Texture;
  /** Shade over a hand's width, and over a finger's */
  wide: Texture;
  fine: Texture;
}

/**
 * What the materials take from the picture itself, in one texture because a shader may have only 16. Left half: shade
 * where things meet, wide in red and fine in green. Right half, at half the resolution: what each place mirrors of the
 * last picture, and in alpha how sure that is.
 */
export class ScreenLight extends Pass {
  readonly target = new WebGLRenderTarget(2, 1, { type: HalfFloatType, depthBuffer: false });
  private readonly size_ = new Vector2(1, 1);
  private readonly shade_ = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { wide: { value: null as Texture | null }, fine: { value: null as Texture | null } },
    vertexShader: 'varying vec2 at; void main(){ at=uv; gl_Position=vec4(position.xy,1.,1.); }',
    fragmentShader: 'uniform sampler2D wide; uniform sampler2D fine; varying vec2 at; void main(){ gl_FragColor=vec4(texture2D(wide,at).r,texture2D(fine,at).r,0.,1.); }',
  });
  private readonly mirror_ = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      depth: { value: null as Texture | null },
      normals: { value: null as Texture | null },
      past: { value: null as Texture | null },
      lens: { value: new Matrix4() },
      unLens: { value: new Matrix4() },
      toPast: { value: new Matrix4() },
      beat: { value: 0 },
    },
    vertexShader: 'varying vec2 at; void main(){ at=uv; gl_Position=vec4(position.xy,1.,1.); }',
    fragmentShader: /* glsl */ `
      uniform highp sampler2D depth; uniform sampler2D normals; uniform sampler2D past; uniform mat4 lens; uniform mat4 unLens; uniform mat4 toPast; uniform float beat; varying vec2 at;
      vec3 place(vec2 uv){ vec4 p=unLens*vec4(vec3(uv,textureLod(depth,uv,0.).r)*2.-1.,1.); return p.xyz/p.w; }
      vec2 seen(vec3 p){ vec4 c=lens*vec4(p,1.); return c.xy/c.w*.5+.5; }
      void main(){
        gl_FragColor=vec4(0.);
        if(textureLod(depth,at,0.).r>=1.) return;
        vec3 p=place(at), n=normalize(textureLod(normals,at,0.).xyz*2.-1.), way=reflect(normalize(p),n);
        float back=smoothstep(.75,.25,way.z);
        if(back<=0.) return;
        float noise=fract(52.9829189*fract(dot(gl_FragCoord.xy+5.588238*mod(beat,32.),vec2(.06711056,.00583715))));
        vec3 from=p+n*(.004-p.z*.002);
        float near=0., t=${FIRST.toFixed(4)}*(.6+.8*noise);
        for(int i=0;i<${STEPS};i++){
          vec3 q=from+way*t;
          if(q.z>-.03) return;
          vec2 uv=seen(q);
          if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))) return;
          float behind=place(uv).z-q.z;
          if(behind>0.&&behind<(t-near)*1.2+.03){
            float a=near, b=t;
            for(int k=0;k<5;k++){ float m=(a+b)*.5; vec3 h=from+way*m; if(place(seen(h)).z>h.z) b=m; else a=m; }
            vec3 hit=from+way*b; uv=seen(hit);
            if(abs(place(uv).z-hit.z)>.04+b*.03) return;
            if(dot(textureLod(normals,uv,0.).xyz*2.-1.,way)>.1) return;
            vec4 was=toPast*vec4(hit,1.); vec2 to=was.xy/was.w*.5+.5;
            vec2 edge=smoothstep(vec2(0.),vec2(.07),to)*smoothstep(vec2(0.),vec2(.07),1.-to);
            float sure=back*edge.x*edge.y*smoothstep(1.,.75,b/${REACH.toFixed(2)});
            gl_FragColor=vec4(min(textureLod(past,to,0.).rgb,vec3(6.))*sure,sure);
            return;
          }
          near=t; t*=${GROWTH.toFixed(5)};
        }
      }`,
  });
  private readonly quad_ = new FullScreenQuad();

  constructor(
    private readonly camera_: PerspectiveCamera,
    { depth, normal, wide, fine }: Measured,
    private readonly steady_: SteadyPass
  ) {
    super();
    this.needsSwap = false;
    Object.assign(this.shade_.uniforms, { wide: { value: wide }, fine: { value: fine } });
    this.mirror_.uniforms.depth.value = depth;
    this.mirror_.uniforms.normals.value = normal;
    this.target.scissorTest = true;
  }

  override setSize(width: number, height: number): void {
    this.size_.set(width, height);
    this.target.setSize(width * 2, height);
  }

  private draw_(renderer: WebGLRenderer, material: ShaderMaterial, x: number, width: number, height: number): void {
    this.target.viewport.set(x, 0, width, height);
    this.target.scissor.set(x, 0, width, height);
    renderer.setRenderTarget(this.target);
    this.quad_.material = material;
    this.quad_.render(renderer);
  }

  override render(renderer: WebGLRenderer): void {
    const { x: width, y: height } = this.size_;
    this.draw_(renderer, this.shade_, 0, width, height);
    const { past, beat } = this.steady_;
    const [w, h] = [Math.ceil(width / 2), Math.ceil(height / 2)];
    if (!past) {
      this.target.viewport.set(width, 0, w, h);
      this.target.scissor.set(width, 0, w, h);
      renderer.setRenderTarget(this.target);
      const alpha = renderer.getClearAlpha();
      renderer.setClearAlpha(0);
      renderer.clearColor();
      renderer.setClearAlpha(alpha);

      return;
    }
    const { uniforms } = this.mirror_;
    uniforms.past.value = past.picture;
    uniforms.lens.value.copy(this.camera_.projectionMatrix);
    uniforms.unLens.value.copy(this.camera_.projectionMatrixInverse);
    uniforms.toPast.value.multiplyMatrices(past.view, this.camera_.matrixWorld);
    uniforms.beat.value = beat;
    this.draw_(renderer, this.mirror_, width, w, h);
  }

  override dispose(): void {
    this.target.dispose();
    this.shade_.dispose();
    this.mirror_.dispose();
    this.quad_.dispose();
  }
}
