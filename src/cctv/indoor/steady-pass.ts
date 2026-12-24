import { HalfFloatType, Matrix4, type PerspectiveCamera, ShaderMaterial, type Texture, Vector2, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * Fine lines do not flicker and noise does not show when a picture is the mean of the last ones. Every picture is drawn a
 * part of a pixel aside, and what the last ones showed is looked up where it was then. Where it does not fit what is there
 * now (a screen that changed, the hand of a clock), it is pulled to the colors around the pixel.
 */

/** Pictures after which the places inside a pixel repeat */
const PLACES = 8;
const NEW_PART = 0.1;

const halton = (i: number, base: number): number => {
  let [f, r, n] = [1, 0, i];
  while (n > 0) {
    f /= base;
    r += f * (n % base);
    n = Math.floor(n / base);
  }

  return r;
};

export class SteadyPass extends Pass {
  private shown_ = SteadyPass.target_();
  private next_ = SteadyPass.target_();
  private readonly before_ = new Matrix4();
  private readonly now_ = new Matrix4();
  private beat_ = 0;
  private hasPast_ = false;
  private readonly straight_ = new Matrix4();
  private readonly material_ = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      drawn: { value: null as Texture | null },
      past: { value: null as Texture | null },
      depth: { value: null as Texture | null },
      size: { value: new Vector2(1, 1) },
      toPast: { value: new Matrix4() },
      part: { value: 1 },
    },
    vertexShader: 'varying vec2 at; void main(){ at=uv; gl_Position=vec4(position.xy,1.,1.); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D drawn; uniform sampler2D past; uniform highp sampler2D depth; uniform vec2 size; uniform mat4 toPast; uniform float part; varying vec2 at;
      vec3 apart(vec3 c){ return vec3(dot(c,vec3(.25,.5,.25)),.5*(c.r-c.b),dot(c,vec3(-.25,.5,-.25))); }
      vec3 whole(vec3 c){ float t=c.x-c.z; return vec3(t+c.y,c.x+c.z,t-c.y); }
      vec3 dim(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); }
      vec3 undim(vec3 c){ return c/max(1.-max(c.r,max(c.g,c.b)),1e-3); }
      vec3 sharp(vec2 uv){
        vec2 p=uv*size, mid=floor(p-.5)+.5, f=p-mid;
        vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w=w1+w2;
        vec2 a=(mid-1.)/size, b=(mid+w2/w)/size, c=(mid+2.)/size;
        vec4 s=vec4(texture2D(past,vec2(b.x,a.y)).rgb,1.)*w.x*w0.y+vec4(texture2D(past,vec2(a.x,b.y)).rgb,1.)*w0.x*w.y+vec4(texture2D(past,b).rgb,1.)*w.x*w.y
          +vec4(texture2D(past,vec2(c.x,b.y)).rgb,1.)*w3.x*w.y+vec4(texture2D(past,vec2(b.x,c.y)).rgb,1.)*w.x*w3.y;
        return max(s.rgb/s.a,vec3(0.));
      }
      void main(){
        vec3 now=dim(max(texture2D(drawn,at).rgb,vec3(0.)));
        if(part>=1.){ gl_FragColor=vec4(undim(now),1.); return; }
        vec3 sum=vec3(0.), squares=vec3(0.); float near=1.;
        for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
          vec2 uv=at+vec2(x,y)/size;
          vec3 c=apart(dim(max(texture2D(drawn,uv).rgb,vec3(0.))));
          sum+=c; squares+=c*c; near=min(near,texture2D(depth,uv).r);
        }
        vec4 was=toPast*vec4(vec3(at,near)*2.-1.,1.);
        vec2 uv=was.xy/was.w*.5+.5;
        if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))){ gl_FragColor=vec4(undim(now),1.); return; }
        vec3 mean=sum/9., spread=sqrt(max(squares/9.-mean*mean,vec3(0.)))*1.35+.002;
        vec3 old=apart(dim(sharp(uv))), away=old-mean, over=abs(away/spread);
        float most=max(over.x,max(over.y,over.z));
        if(most>1.) old=mean+away/most;
        gl_FragColor=vec4(undim(clamp(mix(whole(old),now,part),vec3(0.),vec3(.9985))),1.);
      }`,
  });
  private readonly quad_ = new FullScreenQuad(this.material_);
  private readonly copy_ = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { shown: { value: null as Texture | null } },
    vertexShader: 'varying vec2 at; void main(){ at=uv; gl_Position=vec4(position.xy,1.,1.); }',
    fragmentShader: 'uniform sampler2D shown; varying vec2 at; void main(){ gl_FragColor=texture2D(shown,at); }',
  });
  private readonly copyQuad_ = new FullScreenQuad(this.copy_);

  constructor(
    private readonly camera_: PerspectiveCamera,
    depth: Texture
  ) {
    super();
    this.material_.uniforms.depth.value = depth;
  }

  private static target_(): WebGLRenderTarget {
    return new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  }

  /** The last picture as light, and the way from the world to a place in it; nothing before there is one */
  get past(): { picture: Texture; view: Matrix4 } | null {
    return this.hasPast_ ? { picture: this.shown_.texture, view: this.before_ } : null;
  }

  get beat(): number {
    return this.beat_;
  }

  override setSize(width: number, height: number): void {
    this.shown_.setSize(width, height);
    this.next_.setSize(width, height);
    this.material_.uniforms.size.value.set(width, height);
    this.forget();
  }

  /** After a jump of the camera, or when pictures were left out */
  forget(): void {
    this.hasPast_ = false;
  }

  /** Moves the picture by a part of a pixel. Call `straighten` when it is drawn. */
  shift(): void {
    const { camera_: camera } = this;
    camera.updateMatrixWorld();
    this.straight_.copy(camera.projectionMatrix);
    this.now_.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.beat_ = (this.beat_ + 1) % (PLACES * 8);
    const i = (this.beat_ % PLACES) + 1;
    const { x, y } = this.material_.uniforms.size.value;
    camera.projectionMatrix.elements[8] += ((halton(i, 2) - 0.5) * 2) / x;
    camera.projectionMatrix.elements[9] += ((halton(i, 3) - 0.5) * 2) / y;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  straighten(): void {
    this.camera_.projectionMatrix.copy(this.straight_);
    this.camera_.projectionMatrixInverse.copy(this.straight_).invert();
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const { uniforms } = this.material_;
    uniforms.drawn.value = readBuffer.texture;
    uniforms.past.value = this.shown_.texture;
    uniforms.part.value = this.hasPast_ ? NEW_PART : 1;
    uniforms.toPast.value.copy(this.now_).invert().premultiply(this.before_);
    renderer.setRenderTarget(this.next_);
    this.quad_.render(renderer);
    [this.shown_, this.next_] = [this.next_, this.shown_];
    this.before_.copy(this.now_);
    this.hasPast_ = true;
    this.copy_.uniforms.shown.value = this.shown_.texture;
    renderer.setRenderTarget(writeBuffer);
    this.copyQuad_.render(renderer);
  }

  override dispose(): void {
    this.shown_.dispose();
    this.next_.dispose();
    this.material_.dispose();
    this.quad_.dispose();
    this.copy_.dispose();
    this.copyQuad_.dispose();
  }
}
