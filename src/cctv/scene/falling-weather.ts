import { BufferGeometry, type Camera, Float32BufferAttribute, Group, LineSegments, Points, ShaderMaterial, Vector3 } from 'three';
import type { Precipitation } from '../cctv-conditions';

/** Meters: a box of drops that travels with the camera and wraps round, so a few thousand fill the picture */
const BOX = 26;
const DROPS = 5000;
const FLAKES = 6000;
const PELLETS = 2600;

const WRAP = /* glsl */ `uniform vec3 eye,fall; uniform float time,amount,light; attribute vec3 seed; varying float a;
  vec3 place(){ vec3 p=seed*${BOX.toFixed(1)}+fall*time*(.8+.4*seed.x); return mod(p-eye,${BOX.toFixed(1)})-${(BOX / 2).toFixed(1)}+eye; }`;

/** Meters per second, straight down, and how much of the wind each kind takes up */
const FALL = { rain: [8, 0.7], snow: [1.3, 0.7], hail: [17, 0.35] } as const;

function seeded(count: number): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute(
    'seed',
    new Float32BufferAttribute(
      Array.from({ length: count * 3 }, () => Math.random()),
      3
    )
  );

  return geometry;
}

/** Rain streaks, snow flakes and hailstones in front of the camera */
export class FallingWeather {
  readonly object = new Group();
  private readonly shared_ = {
    eye: { value: new Vector3() },
    time: { value: 0 },
    light: { value: 1 },
    scale: { value: 1 },
  };
  private readonly rain_: LineSegments<BufferGeometry, ShaderMaterial>;
  private readonly snow_: Points<BufferGeometry, ShaderMaterial>;
  private readonly hail_: Points<BufferGeometry, ShaderMaterial>;

  constructor() {
    const drops = new BufferGeometry();
    const seeds: number[] = [];
    const ends: number[] = [];
    for (let i = 0; i < DROPS; i++) {
      const seed = [Math.random(), Math.random(), Math.random()];
      seeds.push(...seed, ...seed);
      ends.push(0, 1);
    }
    drops.setAttribute('position', new Float32BufferAttribute(new Float32Array(DROPS * 6), 3));
    drops.setAttribute('seed', new Float32BufferAttribute(seeds, 3));
    drops.setAttribute('end', new Float32BufferAttribute(ends, 1));
    this.rain_ = new LineSegments(
      drops,
      this.material_(
        `${WRAP} attribute float end; void main(){ a=step(seed.z,amount)*(.22+.26*seed.y);
          vec4 v=viewMatrix*vec4(place()-fall*end*.028,1.); if(-v.z<1.2) a=0.; gl_Position=projectionMatrix*v; }`,
        'uniform float light; varying float a; void main(){ if(a<.01) discard; gl_FragColor=vec4(vec3(.72,.76,.80)*light,a); }'
      )
    );
    this.snow_ = new Points(
      seeded(FLAKES),
      this.material_(
        `${WRAP} uniform float scale; void main(){ vec3 p=place(); p.x+=.25*sin(time*1.3+seed.y*40.); p.z+=.25*cos(time*1.1+seed.z*40.);
          vec4 v=viewMatrix*vec4(p,1.); a=step(seed.z,amount)*.85; if(-v.z<1.) a=0.;
          gl_Position=projectionMatrix*v; gl_PointSize=clamp(scale*(.020+.022*seed.x)/-v.z,1.5,22.); }`,
        `uniform float light; varying float a; void main(){ float r=length(gl_PointCoord-.5)*2.; float s=a*smoothstep(1.,.2,r);
          if(s<.02) discard; gl_FragColor=vec4(vec3(.88,.91,.95)*light,s); }`
      )
    );
    this.hail_ = new Points(
      seeded(PELLETS),
      this.material_(
        `${WRAP} uniform float scale; void main(){ vec4 v=viewMatrix*vec4(place(),1.); a=step(seed.z,amount); if(-v.z<1.2) a=0.;
          gl_Position=projectionMatrix*v; gl_PointSize=clamp(scale*(.010+.012*seed.x*seed.x)/-v.z,1.6,26.); }`,
        // A camera's shutter smears a falling stone; the smear is drawn inside the point
        `uniform float light; varying float a; void main(){ vec2 p=(gl_PointCoord-.5)*vec2(4.5,2.); float s=a*smoothstep(1.,.55,length(p));
          if(s<.02) discard; gl_FragColor=vec4(vec3(.90,.94,.98)*light*(1.1-.35*gl_PointCoord.y),s*.9); }`
      )
    );
    for (const o of [this.rain_, this.snow_, this.hail_]) {
      o.frustumCulled = false;
      o.visible = false;
      this.object.add(o);
    }
  }

  set(kind: Precipitation, intensity: number, windMps: number, light: number): void {
    const amounts = {
      rain: kind === 'rain' ? intensity : kind === 'sleet' ? intensity * 0.6 : kind === 'hail' ? intensity * 0.45 : 0,
      snow: kind === 'snow' ? intensity : kind === 'sleet' ? intensity * 0.3 : 0,
      hail: kind === 'hail' ? intensity : 0,
    };
    this.shared_.light.value = light;
    for (const name of ['rain', 'snow', 'hail'] as const) {
      const o = { rain: this.rain_, snow: this.snow_, hail: this.hail_ }[name];
      const [speed, drift] = FALL[name];
      o.visible = amounts[name] > 0;
      o.material.uniforms.amount.value = amounts[name];
      // The wind blows from the west
      o.material.uniforms.fall.value.set(windMps * drift, -speed, windMps * drift * 0.35);
    }
  }

  /** `pictureHeight` in pixels keeps flakes the same real size on a small and a large picture */
  tick(dt: number, camera: Camera, pictureHeight: number, fovDeg: number): void {
    this.shared_.time.value += dt;
    this.shared_.eye.value.copy(camera.position);
    this.shared_.scale.value = pictureHeight / Math.tan((fovDeg * Math.PI) / 360);
  }

  private material_(vertexShader: string, fragmentShader: string): ShaderMaterial {
    return new ShaderMaterial({
      uniforms: { ...this.shared_, fall: { value: new Vector3() }, amount: { value: 0 } },
      transparent: true,
      depthWrite: false,
      vertexShader,
      fragmentShader,
    });
  }
}
