import * as THREE from 'three';

/** Return a scene-only compressed texture whose largest available mip is smaller. */
export function reduceCompressedTextureMip(texture: THREE.CompressedTexture, levels = 1): THREE.CompressedTexture {
  const dropCount = Math.max(0, Math.floor(levels));
  if (dropCount === 0 || texture.mipmaps.length <= dropCount) return texture;

  const mipmaps = texture.mipmaps.slice(dropCount);
  const baseMip = mipmaps[0];
  const reduced = new THREE.CompressedTexture(
    mipmaps,
    baseMip.width,
    baseMip.height,
    texture.format,
    texture.type,
    texture.mapping as THREE.Mapping,
    texture.wrapS,
    texture.wrapT,
    texture.magFilter,
    texture.minFilter,
    texture.anisotropy,
    texture.colorSpace,
  );
  reduced.name = texture.name;
  reduced.channel = texture.channel;
  reduced.offset.copy(texture.offset);
  reduced.repeat.copy(texture.repeat);
  reduced.center.copy(texture.center);
  reduced.rotation = texture.rotation;
  reduced.matrixAutoUpdate = texture.matrixAutoUpdate;
  reduced.matrix.copy(texture.matrix);
  reduced.premultiplyAlpha = texture.premultiplyAlpha;
  reduced.unpackAlignment = texture.unpackAlignment;
  reduced.userData = { ...texture.userData };
  reduced.needsUpdate = true;
  return reduced;
}
