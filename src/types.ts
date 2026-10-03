export type ModelEntry = {
  name: string;
  meshFile: string;
  materialName: string;
  doubleSided: boolean;
};

export type CharacterConfig = {
  filename: string;
  scaling: number;
  skeletonFile: string;
  materialFile: string;
  models: Map<string, ModelEntry>;
  animations: { name: string; file: string }[];
  hinges: number;
  particles: { name: string; file: string }[];
};

export type ModelCatalogEntry = {
  id: string;
  category: string;
  config: string;
  configVariants: string[];
  counts: { configs: number; meshes: number; materials: number; skeletons: number; textures: number; animations: number };
  format: number;
  complete: boolean;
  supported: boolean;
  animationAliases: Record<string, string>;
};

export type ModelCatalog = {
  summary: { generatedAt: string; total: number; complete: number; supported: number };
  animationLabels: Record<string, string>;
  actionPrefixNotes: {
    prefixes: Record<string, string>;
    patterns: { regex: string; label: string }[];
  };
  models: ModelCatalogEntry[];
};

export type SkeletonBoneData = {
  name: string;
  parent: number;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  children: number[];
};

export type SkeletonData = {
  bones: SkeletonBoneData[];
};

export type MaterialEntry = {
  name: string;
  textureFile: string;
  ambient: [number, number, number];
  diffuse: [number, number, number];
  specular: [number, number, number];
  emissive: [number, number, number];
  power: number;
};

export type Preset = {
  id: string;
  label: string;
  seal: string;
  config: string;
  parts: string[];
  scale: number;
  note: string;
};
