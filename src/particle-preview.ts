import * as THREE from 'three';
import { resolveResourcePath } from './parsers';
import { applyVmmFrame, loadVmmGeometry } from './vmm-preview';

type Track = { time: number; value: number[]; c1?: number[]; c2?: number[] }[];
type TextureFrame = { texture: THREE.Texture; map?: THREE.Texture; duration: number; uvMin: number[]; uvMax: number[] };
type TextureFrameData = { texturePath: string; duration: number; uvMin: number[]; uvMax: number[] };
type AnimatedBillboard = {
  sprite: THREE.Sprite;
  maps: THREE.Texture[];
  textureFrames: TextureFrame[];
  textureDuration: number;
  tileRange: [number, number] | null;
  startTime: number;
  basePosition: THREE.Vector3;
  emitterOffset: THREE.Vector3;
  scale: Track;
  alpha: Track;
  color: Track;
  path: Track;
  lifetime: number;
};
type AnimatedVmmMesh = {
  mesh: THREE.Mesh;
  frames: Float32Array[];
  vertexCount: number;
  frameRate: number;
  textureFrames: TextureFrame[];
  textureDuration: number;
  alpha: Track;
  color: Track;
  path: Track;
  whirl: Track;
  baseRotation: THREE.Euler;
  lifetime: number;
};
type AnimatedPlane = {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  frames: TextureFrame[];
  textureDuration: number;
  startTime: number;
  basePosition: THREE.Vector3;
  emitterOffset: THREE.Vector3;
  scale: Track;
  alpha: Track;
  color: Track;
  lifetime: number;
  defaultSize: number;
};
export type ParticleLayerReport = { index: number; flag: string; status: 'rendered' | 'control' | 'skipped' | 'not-selected'; detail: string };

const textureListCache = new Map<string, Promise<TextureFrameData[]>>();

function vector(value: string | null | undefined): number[] {
  return (value ?? '').replace(/[{}]/g, '').split(',').map(Number).filter(Number.isFinite);
}

function readTrack(ticker: Element | null): Track {
  if (!ticker) return [];
  return [...ticker.querySelectorAll('value')].flatMap((node) => {
    const time = Number(node.querySelector('time')?.textContent ?? 0);
    const values = vector(node.querySelector('line_c')?.textContent);
    return Number.isFinite(time) && values.length ? [{ time, value: values }] : [];
  }).sort((a, b) => a.time - b.time);
}

function readVectorTrack(ticker: Element | null): Track {
  if (!ticker) return [];
  return [...ticker.querySelectorAll('value')].flatMap((node) => {
    const time = Number(node.querySelector('time')?.textContent ?? 0);
    const values = vector(node.querySelector('value')?.textContent);
    if (!Number.isFinite(time) || !values.length) return [];
    const c1 = node.querySelector(':scope > bezier_c1_able')?.textContent?.trim() === 'true'
      ? vector(node.querySelector(':scope > bezier_c1')?.textContent) : [];
    const c2 = node.querySelector(':scope > bezier_c2_able')?.textContent?.trim() === 'true'
      ? vector(node.querySelector(':scope > bezier_c2')?.textContent) : [];
    return [{ time, value: values, c1: c1.length === values.length ? c1 : undefined, c2: c2.length === values.length ? c2 : undefined }];
  }).sort((a, b) => a.time - b.time);
}

function trackDuration(...tracks: Track[]): number {
  return Math.max(0.1, ...tracks.flatMap((track) => track.map((key) => key.time)));
}

function sampleLooping(track: Track, time: number, duration: number, fallback: number[]): number[] {
  return sample(track, time % Math.max(0.1, duration), fallback);
}

function sample(track: Track, time: number, fallback: number[]): number[] {
  if (!track.length) return fallback;
  if (time <= track[0].time) return track[0].value;
  const last = track[track.length - 1];
  if (time >= last.time) return last.value;
  const upper = track.findIndex((key) => key.time >= time);
  const a = track[upper - 1];
  const b = track[upper];
  const amount = (time - a.time) / Math.max(0.0001, b.time - a.time);
  if (a.c2 || b.c1) {
    const c1 = a.c2 ?? a.value;
    const c2 = b.c1 ?? b.value;
    const inverse = 1 - amount;
    return a.value.map((value, index) => inverse ** 3 * value
      + 3 * inverse ** 2 * amount * (c1[index] ?? value)
      + 3 * inverse * amount ** 2 * (c2[index] ?? (b.value[index] ?? value))
      + amount ** 3 * (b.value[index] ?? value));
  }
  return a.value.map((value, index) => THREE.MathUtils.lerp(value, b.value[index] ?? value, amount));
}

function ticker(effect: Element, flag: string): Element | null {
  return [...effect.querySelectorAll(':scope > FX_Tickers > FX_Ticker')]
    .find((item) => item.getAttribute('FX_Flag') === flag) ?? null;
}

function enclosingSetPath(effect: Element): Track {
  let parent = effect.parentElement?.closest('FX_Effect') ?? null;
  while (parent) {
    if (parent.getAttribute('FX_Flag')?.startsWith('eSet')) return readVectorTrack(ticker(parent, 'pPath'));
    parent = parent.parentElement?.closest('FX_Effect') ?? null;
  }
  return [];
}

function readTileRange(tickerElement: Element | null): [number, number] | null {
  const fromText = tickerElement?.querySelector(':scope > range_play > range_from')?.textContent;
  const toText = tickerElement?.querySelector(':scope > range_play > range_to')?.textContent;
  if (!fromText?.trim() || !toText?.trim()) return null;
  const from = Number(fromText);
  const to = Number(toText);
  return Number.isFinite(from) && Number.isFinite(to) ? [Math.max(0, Math.floor(from)), Math.max(0, Math.floor(to))] : null;
}

function parseTextureList(path: string): Promise<TextureFrameData[]> {
  let cached = textureListCache.get(path);
  if (!cached) {
    cached = (async () => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`TLT 文件不存在 (${response.status})`);
      const text = new TextDecoder('utf-16le').decode(await response.arrayBuffer()).replace(/^\uFEFF/, '');
      const xml = new DOMParser().parseFromString(text, 'application/xml');
      if (xml.querySelector('parsererror') || !xml.querySelector('TextureList')) throw new Error('TLT 纹理列表格式不受支持');
      const frames = [...xml.querySelectorAll('TextureList > KeyFrame')].flatMap((frame) => {
        const texturePath = frame.querySelector('TextureName')?.textContent?.trim();
        if (!texturePath) return [];
        const uvMin = vector(frame.querySelector('UVMin')?.textContent);
        const uvMax = vector(frame.querySelector('UVMax')?.textContent);
        return [{
          texturePath: resolveResourcePath(texturePath),
          duration: Math.max(1, Number(frame.getAttribute('FrameLength')) || 1),
          uvMin: uvMin.length >= 2 ? uvMin : [0, 0],
          uvMax: uvMax.length >= 2 ? uvMax : [1, 1],
        }];
      });
      if (!frames.length) throw new Error('TLT 中没有有效纹理帧');
      return frames;
    })();
    textureListCache.set(path, cached);
    cached.catch(() => textureListCache.delete(path));
  }
  return cached;
}

function makeTextureMap(frame: Pick<TextureFrame, 'texture' | 'uvMin' | 'uvMax'>): THREE.Texture {
  const map = frame.texture.clone();
  map.repeat.set(Math.max(0.0001, frame.uvMax[0] - frame.uvMin[0]), Math.max(0.0001, frame.uvMax[1] - frame.uvMin[1]));
  map.offset.set(frame.uvMin[0], 1 - frame.uvMax[1]);
  map.needsUpdate = true;
  return map;
}

function alphaMaskFromDds(texture: THREE.Texture): THREE.DataTexture | null {
  const mip = (texture as THREE.CompressedTexture).mipmaps?.[0];
  if (texture.format !== THREE.RGBAFormat || !mip || !(mip.data instanceof Uint8Array)) return null;
  const source = mip.data;
  if (source.length < mip.width * mip.height * 4) return null;
  const pixels = new Uint8Array(mip.width * mip.height * 4);
  for (let pixel = 0; pixel < mip.width * mip.height; pixel++) {
    pixels[pixel * 4] = 255;
    pixels[pixel * 4 + 1] = source[pixel * 4 + 3];
    pixels[pixel * 4 + 2] = 255;
    pixels[pixel * 4 + 3] = 255;
  }
  const mask = new THREE.DataTexture(pixels, mip.width, mip.height, THREE.RGBAFormat);
  mask.flipY = texture.flipY;
  mask.needsUpdate = true;
  return mask;
}

export async function loadParticlePreview(path: string, loadTexture: (path: string) => Promise<THREE.Texture>, options: { layerIndex?: number; loop?: boolean } = {}): Promise<{
  group: THREE.Group;
  update: (time: number) => void;
  duration: number;
  layers: ParticleLayerReport[];
}> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`GFX 文件不存在 (${response.status})`);
  const text = new TextDecoder('utf-16le').decode(await response.arrayBuffer()).replace(/^\uFEFF/, '');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror') || !xml.querySelector('FX_File')) throw new Error('GFX XML 格式不受支持');

  const group = new THREE.Group();
  const animated: AnimatedBillboard[] = [];
  const animatedMeshes: AnimatedVmmMesh[] = [];
  const animatedPlanes: AnimatedPlane[] = [];
  const layers: ParticleLayerReport[] = [];
  const emitterSpawnCounts = new Map<Element, number>();
  const effectNodes = [...xml.querySelectorAll('FX_Effect')];
  for (const [index, effect] of effectNodes.entries()) {
    const flag = effect.getAttribute('FX_Flag') ?? '';
    const report = (status: ParticleLayerReport['status'], detail: string): void => { layers.push({ index, flag, status, detail }); };
    if (options.layerIndex !== undefined && options.layerIndex !== index) {
      report('not-selected', '本次未选中此层');
      continue;
    }
    if (flag.startsWith('eEmitter')) {
      const generator = effect.querySelector(':scope > FX_Generator');
      const generatorCount = Math.max(1, Number(generator?.querySelector(':scope > generate_particles')?.textContent) || 1);
      const interval = Math.max(0.001, Number(generator?.querySelector(':scope > generate_interval')?.textContent) || 0.1);
      const emitterLife = Math.max(0.001, Number(effect.querySelector(':scope > FX_Life > life_time')?.textContent) || 0.1);
      const spawnCount = generatorCount <= 1 ? Math.max(1, Math.ceil(emitterLife / interval)) : generatorCount;
      emitterSpawnCounts.set(effect, spawnCount);
      const nestedSet = [...effect.querySelectorAll('FX_Effect')].some((child) => child.getAttribute('FX_Flag')?.startsWith('eSet'));
      report('control', `发射器：${spawnCount} 次子粒子生成，间隔 ${interval}s；${nestedSet ? '嵌套 eSet 的多次生成尚未复刻' : '直系子层按生成时刻播放'}`);
      continue;
    }
    if (flag.startsWith('eSet')) {
      const path = readVectorTrack(ticker(effect, 'pPath'));
      report('control', `容器路径：${path.length} 个位置关键帧；应用于子层`);
      continue;
    }
    if (flag.startsWith('eMesh')) {
      const traits = effect.querySelector(':scope > FX_Traits');
      const meshName = traits?.querySelector(':scope > resource_vmm')?.textContent?.trim();
      const textureName = traits?.querySelector(':scope > resource_clip')?.textContent?.trim();
      const textureListName = traits?.querySelector(':scope > resource_tlt')?.textContent?.trim();
      if (!meshName) { report('skipped', '缺少 resource_vmm'); continue; }
      try {
        const vmm = await loadVmmGeometry(resolveResourcePath(meshName));
        const textureFrames: TextureFrame[] = textureListName
          ? await Promise.all((await parseTextureList(resolveResourcePath(textureListName))).map(async (frame) => ({
            ...frame,
            texture: await loadTexture(frame.texturePath),
          })))
          : textureName
            ? [{ texture: await loadTexture(resolveResourcePath(textureName)), duration: 1, uvMin: [0, 0], uvMax: [1, 1] }]
            : [];
        if (!textureFrames.length) { report('skipped', '缺少可用的 resource_tlt/resource_clip 贴图'); continue; }
        const uvAttribute = vmm.geometry.getAttribute('uv');
        const hasWrappedUv = uvAttribute && Array.from({ length: uvAttribute.count }, (_, index) => index)
          .some((index) => uvAttribute.getX(index) < 0 || uvAttribute.getX(index) > 1 || uvAttribute.getY(index) < 0 || uvAttribute.getY(index) > 1);
        textureFrames.forEach((frame) => {
          frame.map = makeTextureMap(frame);
          if (hasWrappedUv) {
            frame.map.wrapS = THREE.RepeatWrapping;
            frame.map.wrapT = THREE.RepeatWrapping;
            frame.map.needsUpdate = true;
          }
        });
        const material = new THREE.MeshBasicMaterial({
          map: textureFrames[0].map,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(vmm.geometry, material);
        const hang = effect.querySelector(':scope > FX_Hang');
        const localPosition = vector(hang?.querySelector(':scope > ref_pos')?.textContent);
        const localRotation = vector(hang?.querySelector(':scope > ref_rad')?.textContent);
        if (localPosition.length >= 3) mesh.position.fromArray(localPosition.slice(0, 3));
        if (localRotation.length >= 3) mesh.rotation.set(localRotation[0], localRotation[1], localRotation[2]);
        mesh.userData.ownsMaps = textureFrames.map((frame) => frame.map);
        group.add(mesh);
        const alpha = readTrack(ticker(effect, 'pAlpha'));
        const color = readTrack(ticker(effect, 'pColor'));
        const ownPath = readVectorTrack(ticker(effect, 'pPath'));
        const path = ownPath.length ? ownPath : enclosingSetPath(effect);
        const whirl = readTrack(ticker(effect, 'pWhirl'));
        const lifetime = Math.max(Number(effect.querySelector(':scope > FX_Life > life_time')?.textContent) || 0, trackDuration(alpha, color, path, whirl));
        animatedMeshes.push({
          mesh,
          frames: vmm.frames,
          vertexCount: vmm.vertexCount,
          frameRate: 30,
          textureFrames,
          textureDuration: textureFrames.reduce((sum, frame) => sum + frame.duration, 0),
          alpha,
          color,
          path,
          whirl,
          baseRotation: mesh.rotation.clone(),
          lifetime,
        });
        report('rendered', `VMM ${meshName} · ${textureListName ? `TLT ${textureListName}` : textureName}`);
      } catch (error) {
        report('skipped', error instanceof Error ? error.message : String(error));
      }
      continue;
    }
    if (flag.startsWith('eHalo') || flag.startsWith('eDecal')) {
      const traits = effect.querySelector(':scope > FX_Traits');
      const textureListName = traits?.querySelector(':scope > resource_tlt')?.textContent?.trim();
      if (!textureListName) { report('skipped', '缺少 resource_tlt'); continue; }
      try {
        const frames: TextureFrame[] = await Promise.all(
          (await parseTextureList(resolveResourcePath(textureListName))).map(async (frame) => ({
            ...frame,
            texture: await loadTexture(frame.texturePath),
          })),
        );
        frames.forEach((frame) => { frame.map = makeTextureMap(frame); });
        const clipName = traits?.querySelector(':scope > resource_clip')?.textContent?.trim();
        const clip = clipName ? await loadTexture(resolveResourcePath(clipName)) : null;
        const alphaMask = clip ? alphaMaskFromDds(clip) : null;
        const material = new THREE.MeshBasicMaterial({
          map: frames[0].map,
          alphaMap: alphaMask,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
        });
        const geometry = new THREE.PlaneGeometry(1, 1);
        const hang = effect.querySelector(':scope > FX_Hang');
        const hangPosition = vector(hang?.querySelector(':scope > ref_pos')?.textContent);
        const basePosition = new THREE.Vector3().fromArray(hangPosition.length >= 3 ? hangPosition.slice(0, 3) : [0, 0, 0]);
        const alpha = readTrack(ticker(effect, 'pAlpha'));
        const scale = readTrack(ticker(effect, 'pScale'));
        const color = readTrack(ticker(effect, 'pColor'));
        const lifetime = trackDuration(alpha, scale, color);
        const seed = effect.closest('FX_EffectSeed');
        const emitter = seed?.parentElement?.closest('FX_Effect') ?? null;
        const emitterCount = emitter ? (emitterSpawnCounts.get(emitter) ?? 1) : 1;
        const emitterInterval = Math.max(0.001, Number(emitter?.querySelector(':scope > FX_Generator > generate_interval')?.textContent) || 0.1);
        const emitterPath = emitter ? readVectorTrack(ticker(emitter, 'pPath')) : [];
        const emitterHang = vector(emitter?.querySelector(':scope > FX_Hang > ref_pos')?.textContent);
        const defaultSize = flag.startsWith('eHalo')
          ? Math.max(0.01, Number(traits?.querySelector(':scope > radii_scale')?.textContent) || 0.5) * 2
          : 1;
        for (let spawn = 0; spawn < emitterCount; spawn++) {
          const startTime = emitter ? spawn * emitterInterval : 0;
          const mesh = new THREE.Mesh(geometry, material.clone());
          if (spawn === 0) mesh.userData.ownsMaps = [...frames.map((frame) => frame.map!), ...(alphaMask ? [alphaMask] : [])];
          mesh.rotation.x = -Math.PI / 2;
          mesh.renderOrder = 2;
          group.add(mesh);
          const inherited = sample(emitterPath, startTime, emitterHang.length >= 3 ? emitterHang : [0, 0, 0]);
          animatedPlanes.push({
            mesh,
            frames,
            textureDuration: frames.reduce((sum, frame) => sum + frame.duration, 0),
            startTime,
            basePosition,
            emitterOffset: new THREE.Vector3().fromArray(inherited.slice(0, 3)),
            scale,
            alpha,
            color,
            lifetime,
            defaultSize,
          });
        }
        report('rendered', `${flag} 水平贴片近似预览 · TLT ${textureListName}${clipName ? ` · 附加贴图 ${clipName} ${alphaMask ? '已用作透明遮罩' : '已加载，遮罩格式待支持'}` : ''}${emitter ? ` · 发射器生成 ${emitterCount} 个实例` : ''}`);
      } catch (error) {
        report('skipped', error instanceof Error ? error.message : String(error));
      }
      continue;
    }
    if (!flag.startsWith('eBillboard') && !flag.startsWith('eLeaf')) {
      report('skipped', `不支持的图层类型 ${flag || '(空)'}`);
      continue;
    }
    // Client GFX files commonly suffix billboard kinds (eBillboard_bg,
    // eBillboard_xing, etc.) and use eLeaf for sprite-like layers.
    if (!flag.startsWith('eBillboard') && !flag.startsWith('eLeaf')) continue;
    const traits = effect.querySelector(':scope > FX_Traits');
    const textureName = traits?.querySelector(':scope > resource_clip')?.textContent?.trim();
    const textureListName = traits?.querySelector(':scope > resource_tlt')?.textContent?.trim();
    let textureFrames: TextureFrame[] = [];
    if (textureListName) {
      const frames = await parseTextureList(resolveResourcePath(textureListName));
      textureFrames = await Promise.all(frames.map(async (frame) => ({ ...frame, texture: await loadTexture(frame.texturePath) })));
    } else if (textureName) {
      textureFrames = [{ texture: await loadTexture(resolveResourcePath(textureName)), duration: 1, uvMin: [0, 0], uvMax: [1, 1] }];
    }
    if (!textureFrames.length) { report('skipped', '没有可用的 resource_tlt/resource_clip 贴图帧'); continue; }
    textureFrames.forEach((frame) => {
      // Each atlas frame needs its own UV transform. Emitter instances can
      // display different frames in the same render pass.
      frame.map = makeTextureMap(frame);
    });
    const maps = textureFrames.map((frame) => frame.map!);
    const material = new THREE.SpriteMaterial({
      map: textureFrames[0].map!,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });
    const sprite = new THREE.Sprite(material);
    const hang = effect.querySelector(':scope > FX_Hang');
    const localPosition = vector(hang?.querySelector(':scope > ref_pos')?.textContent);
    const localRotation = vector(hang?.querySelector(':scope > ref_rad')?.textContent);
    if (localPosition.length >= 3) sprite.position.fromArray(localPosition.slice(0, 3));
    // Sprite remains camera-facing, but preserve the authored in-plane roll.
    if (localRotation.length >= 3) sprite.material.rotation = localRotation[2];
    sprite.userData.ownsMaps = maps;
    const particle = effect.closest('FX_Particle');
    const alpha = readTrack(ticker(effect, 'pAlpha'));
    const scale = readTrack(ticker(effect, 'pScale'));
    const color = readTrack(ticker(effect, 'pColor'));
    const tileRange = readTileRange(ticker(effect, 'pAniTile'));
    const seed = effect.closest('FX_EffectSeed');
    const emitter = seed?.parentElement?.closest('FX_Effect') ?? null;
    const ownPath = readVectorTrack(ticker(effect, 'pPath'));
    const setPath = enclosingSetPath(effect);
    const path = ownPath.length ? ownPath : emitter ? [] : setPath;
    const lifetime = Math.max(Number(particle?.querySelector(':scope > FX_Life > life_time')?.textContent) || 0, trackDuration(alpha, scale, color, path));
    const emitterCount = emitter ? (emitterSpawnCounts.get(emitter) ?? 1) : 1;
    const emitterGenerator = emitter?.querySelector(':scope > FX_Generator');
    const emitterInterval = Math.max(0.001, Number(emitterGenerator?.querySelector(':scope > generate_interval')?.textContent) || 0.1);
    const emitterLife = Math.max(0.001, Number(emitter?.querySelector(':scope > FX_Life > life_time')?.textContent) || 0.1);
    const emitterPath = readVectorTrack(ticker(emitter ?? effect, 'pPath'));
    const emitterHang = emitter?.querySelector(':scope > FX_Hang');
    const emitterHangPosition = vector(emitterHang?.querySelector(':scope > ref_pos')?.textContent);
    const emitterWhirl = readVectorTrack(ticker(emitter ?? effect, 'pWhirl'));
    const basePosition = new THREE.Vector3().fromArray(localPosition.length >= 3 ? localPosition.slice(0, 3) : [0, 0, 0]);
    const textureDuration = textureFrames.reduce((sum, frame) => sum + frame.duration, 0);
    for (let spawn = 0; spawn < emitterCount; spawn++) {
      const startTime = emitter ? spawn * emitterInterval : 0;
      const instance = spawn === 0 ? sprite : new THREE.Sprite(sprite.material.clone());
      if (emitter) {
        const inherited = sample(emitterPath, startTime, emitterHangPosition.length >= 3 ? emitterHangPosition : [0, 0, 0]);
        const setPosition = sample(setPath, startTime, [0, 0, 0]);
        const inheritedPosition = new THREE.Vector3().fromArray(inherited.slice(0, 3))
          .add(new THREE.Vector3().fromArray(setPosition.slice(0, 3)));
        instance.material.rotation = (localRotation[2] ?? 0) + (sample(emitterWhirl, startTime, [0, 0, 0])[2] ?? 0);
        group.add(instance);
        animated.push({
          sprite: instance,
          maps,
          textureFrames,
          textureDuration,
          tileRange,
          startTime,
          basePosition,
          emitterOffset: inheritedPosition,
          scale,
          alpha,
          color,
          path,
          lifetime,
        });
      } else {
        group.add(instance);
        animated.push({
          sprite: instance,
          maps,
          textureFrames,
          textureDuration,
          tileRange,
          startTime,
          basePosition,
          emitterOffset: new THREE.Vector3(),
          scale,
          alpha,
          color,
          path,
          lifetime,
        });
      }
    }
    const tileRangeSummary = tileRange ? ` · pAniTile ${tileRange[0]}–${tileRange[1]}` : '';
    report('rendered', `${flag} · ${textureListName || textureName}${emitter ? ` · 发射器生成 ${emitterCount} 个实例` : ''}${tileRangeSummary}`);
  }
  if (!animated.length && !animatedMeshes.length && !animatedPlanes.length && layers.length === 0) {
    throw new Error('GFX 中没有可读取的图层');
  }

  const duration = Math.max(
    0.1,
    Number(xml.querySelector('FX_File > Time')?.textContent) || 0,
    ...animated.map((item) => item.startTime + item.lifetime),
    ...animatedMeshes.map((item) => item.lifetime),
    ...animatedPlanes.map((item) => item.startTime + item.lifetime),
  );
  const update = (time: number): void => {
    const playbackTime = options.loop === false ? time : ((time % duration) + duration) % duration;
    animated.forEach((item) => {
      const phase = playbackTime - item.startTime;
      const active = phase >= 0 && phase <= item.lifetime;
      item.sprite.visible = active;
      if (!active) return;
      const scale = sample(item.scale, phase, [0.2, 0.2]);
      const color = sample(item.color, phase, [1, 1, 1, 1]);
      const alpha = sample(item.alpha, phase, [1])[0];
      item.sprite.scale.set(Math.max(0.001, Math.abs(scale[0] ?? 0.2)), Math.max(0.001, Math.abs(scale[1] ?? scale[0] ?? 0.2)), 1);
      const position = sample(item.path, phase, []);
      if (position.length >= 3) item.sprite.position.set(position[0], position[1], position[2]).add(item.emitterOffset);
      else item.sprite.position.copy(item.basePosition).add(item.emitterOffset);
      item.sprite.material.color.setRGB(color[0] ?? 1, color[1] ?? 1, color[2] ?? 1);
      item.sprite.material.opacity = THREE.MathUtils.clamp(alpha, 0, 1);
      if (item.textureFrames.length > 1) {
        let frameIndex = 0;
        if (item.tileRange) {
          const start = Math.min(item.textureFrames.length - 1, item.tileRange[0]);
          const end = Math.min(item.textureFrames.length - 1, Math.max(start, item.tileRange[1]));
          frameIndex = start + (Math.floor(Math.max(0, phase) * 30) % (end - start + 1));
        } else {
          let frameTime = (Math.max(0, phase) * 30) % item.textureDuration;
          while (frameIndex < item.textureFrames.length - 1 && frameTime >= item.textureFrames[frameIndex].duration) {
            frameTime -= item.textureFrames[frameIndex].duration;
            frameIndex++;
          }
        }
        const frame = item.textureFrames[frameIndex];
        frame.map!.repeat.set(Math.max(0.0001, frame.uvMax[0] - frame.uvMin[0]), Math.max(0.0001, frame.uvMax[1] - frame.uvMin[1]));
        frame.map!.offset.set(frame.uvMin[0], 1 - frame.uvMax[1]);
        item.sprite.material.map = frame.map!;
      }
    });
    animatedMeshes.forEach((item) => {
      const phase = playbackTime;
      item.mesh.visible = phase >= 0 && phase <= item.lifetime;
      if (!item.mesh.visible) return;
      const alpha = sample(item.alpha, phase, [1])[0];
      const material = item.mesh.material as THREE.MeshBasicMaterial;
      material.opacity = THREE.MathUtils.clamp(alpha, 0, 1);
      const color = sample(item.color, phase, [1, 1, 1]);
      material.color.setRGB(color[0] ?? 1, color[1] ?? 1, color[2] ?? 1);
      const position = sample(item.path, phase, []);
      if (position.length >= 3) item.mesh.position.fromArray(position.slice(0, 3));
      const whirl = sample(item.whirl, phase, [0, 0, 0]);
      item.mesh.rotation.set(
        item.baseRotation.x + (whirl[0] ?? 0),
        item.baseRotation.y + (whirl[1] ?? 0),
        item.baseRotation.z + (whirl[2] ?? 0),
      );
      if (item.frames.length > 1) {
        const frame = Math.floor(phase * item.frameRate) % item.frames.length;
        applyVmmFrame(item.mesh.geometry, item.frames[frame], item.vertexCount);
      }
      if (item.textureFrames.length > 1) {
        let frameTime = (phase * 30) % item.textureDuration;
        let frameIndex = 0;
        while (frameIndex < item.textureFrames.length - 1 && frameTime >= item.textureFrames[frameIndex].duration) {
          frameTime -= item.textureFrames[frameIndex].duration;
          frameIndex++;
        }
        (item.mesh.material as THREE.MeshBasicMaterial).map = item.textureFrames[frameIndex].map!;
      }
    });
    animatedPlanes.forEach((item) => {
      const phase = playbackTime - item.startTime;
      item.mesh.visible = phase >= 0 && phase <= item.lifetime;
      if (!item.mesh.visible) return;
      const size = sample(item.scale, phase, [item.defaultSize, item.defaultSize]);
      item.mesh.scale.set(Math.max(0.001, Math.abs(size[0] ?? item.defaultSize)), Math.max(0.001, Math.abs(size[1] ?? size[0] ?? item.defaultSize)), 1);
      item.mesh.position.copy(item.basePosition).add(item.emitterOffset);
      item.mesh.position.y += 0.003;
      const color = sample(item.color, phase, [1, 1, 1]);
      item.mesh.material.color.setRGB(color[0] ?? 1, color[1] ?? 1, color[2] ?? 1);
      item.mesh.material.opacity = THREE.MathUtils.clamp(sample(item.alpha, phase, [1])[0], 0, 1);
      if (item.frames.length > 1) {
        let frameTime = (phase * 30) % item.textureDuration;
        let frameIndex = 0;
        while (frameIndex < item.frames.length - 1 && frameTime >= item.frames[frameIndex].duration) {
          frameTime -= item.frames[frameIndex].duration;
          frameIndex++;
        }
        item.mesh.material.map = item.frames[frameIndex].map!;
      }
    });
  };
  update(0);
  return { group, update, duration, layers };
}
