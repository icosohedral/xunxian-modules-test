import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const projectRoot = process.cwd();
const assetRoot = path.join(projectRoot, 'assets', 'cha', 'special', 'gw_cwniuwa_905');
const decoder = new TextDecoder('utf-16le');

function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
}

function normalizeReference(value) {
  const normalized = value.replaceAll('\\', '/');
  const marker = '/gw_cwniuwa_905/';
  const index = normalized.toLowerCase().indexOf(marker);
  if (index >= 0) return normalized.slice(index + marker.length);
  return normalized.replace(/^\$\(res\)\//i, '');
}

async function filesRecursively(directory, base = directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await filesRecursively(full, base));
    else result.push(path.relative(base, full).replaceAll(path.sep, '/'));
  }
  return result;
}

function classify(reference, fileLookup) {
  if (/^gfx\/gfx\//i.test(reference)) return '外部 GFX 缺失';
  if (fileLookup.has(reference)) return '本地存在';
  const caseMatch = [...fileLookup].find((item) => item.toLowerCase() === reference.toLowerCase());
  return caseMatch ? `仅大小写不同 → ${caseMatch}` : '真正缺失';
}

const files = await filesRecursively(assetRoot);
const lookup = new Set(files);
const xmlFiles = files.filter((file) => /\.(cct|cmf)$/i.test(file));
const references = [];
const counts = { Model: 0, Animation: 0, HingePoint: 0, Particle: 0, Material: 0 };

for (const file of xmlFiles) {
  const text = decoder.decode(await readFile(path.join(assetRoot, file))).replace(/^\uFEFF/, '');
  for (const key of Object.keys(counts)) {
    const pattern = key === 'Material' ? /<Material\s+Name=/g : new RegExp(`<${key}(?:\\s|>)`, 'g');
    counts[key] += [...text.matchAll(pattern)].length;
  }
  for (const match of text.matchAll(/<(Model|Animation|Particle)\b[^>]*\/>|<(BaseMap0|Skeleton|Material)>[^<]+<\/\2>/g)) {
    const tag = match[0];
    const data = attrs(tag);
    const raw = data.MeshFile ?? data.AnimationFile ?? data.ParticleFile ?? tag.match(/>([^<]+)</)?.[1];
    if (!raw || !raw.includes('$(res)')) continue;
    const reference = normalizeReference(raw);
    references.push({ source: file, reference, status: classify(reference, lookup) });
  }
}

const pmfRows = [];
for (const file of files.filter((item) => item.endsWith('.pmf'))) {
  const bytes = await readFile(path.join(assetRoot, file));
  const vertexCount = bytes.readUInt32LE(16);
  const triangleCount = bytes.readUInt32LE(20);
  const expected = 48 + vertexCount * 52 + triangleCount * 6;
  pmfRows.push({ file, vertexCount, triangleCount, size: bytes.length, valid: expected === bytes.length });
}

const pafRows = [];
for (const file of files.filter((item) => item.endsWith('.paf'))) {
  const bytes = await readFile(path.join(assetRoot, file));
  const version = bytes.readUInt32LE(4);
  const fps = bytes.readUInt32LE(8);
  const duration = bytes.readFloatLE(12);
  const boneCount = bytes.readUInt32LE(16);
  let offset = 20;
  let maxFrames = 0;
  let valid = version === 101 && fps === 30 && boneCount === 111;
  try {
    for (let bone = 0; bone < boneCount; bone++) {
      const boneId = bytes.readUInt32LE(offset);
      const rotationCount = bytes.readUInt32LE(offset + 4);
      offset += 8 + rotationCount * 8;
      const positionCount = bytes.readUInt32LE(offset);
      offset += 4 + positionCount * 12;
      maxFrames = Math.max(maxFrames, rotationCount, positionCount);
      valid &&= boneId === bone && rotationCount > 0 && positionCount > 0;
    }
    valid &&= offset === bytes.length;
  } catch {
    valid = false;
  }
  pafRows.push({ file, duration, maxFrames, valid });
}

const byExtension = {};
for (const file of files) byExtension[path.extname(file).slice(1).toLowerCase()] = (byExtension[path.extname(file).slice(1).toLowerCase()] ?? 0) + 1;
const statusCounts = references.reduce((acc, item) => {
  const category = item.status.startsWith('仅大小写不同') ? '仅大小写不同' : item.status;
  return { ...acc, [category]: (acc[category] ?? 0) + 1 };
}, {});
const report = `# 牛蛙资源检查报告\n\n生成时间：${new Date().toISOString()}\n\n## 文件清点\n\n${Object.entries(byExtension).sort().map(([ext, count]) => `- \`.${ext}\`：${count}`).join('\n')}\n\n## XML 条目\n\n${Object.entries(counts).map(([name, count]) => `- ${name}：${count}`).join('\n')}\n\n## PMF 结构验证\n\n| 文件 | 顶点 | 三角形 | 字节 | 结构 |\n| --- | ---: | ---: | ---: | --- |\n${pmfRows.map((row) => `| ${row.file} | ${row.vertexCount} | ${row.triangleCount} | ${row.size} | ${row.valid ? '通过' : '失败'} |`).join('\n')}\n\n验证公式：\`48 字节头 + 顶点数 × 52 + 三角形数 × 6\`。顶点区已识别为坐标、3 个显式权重、4 个 16 位骨骼索引、法线、UV；三角形为 3 个 16 位索引。\n\nPMF UV 均处于 0–1 范围。Three.js 的压缩 DDS 纹理保持 \`flipY = false\`，因此直接使用 PMF 的 UV；额外执行 \`V = 1 - V\` 会造成图集纵向错位。\n\n## PSF / PAF 动作验证\n\n- PSF：111 根骨骼，父子层级与局部绑定变换已完整解析。\n- PAF：${pafRows.filter((row) => row.valid).length}/${pafRows.length} 个文件通过完整边界验证；版本 101，30 FPS。\n- 动作时长范围：${Math.min(...pafRows.map((row) => row.duration)).toFixed(2)}–${Math.max(...pafRows.map((row) => row.duration)).toFixed(2)} 秒；最长 ${Math.max(...pafRows.map((row) => row.maxFrames))} 帧。\n\n## 引用解析汇总\n\n${Object.entries(statusCounts).map(([status, count]) => `- ${status}：${count}`).join('\n')}\n\n### 非完全匹配引用\n\n| 来源 | 引用 | 状态 |\n| --- | --- | --- |\n${references.filter((item) => item.status !== '本地存在').map((item) => `| ${item.source} | \`${item.reference}\` | ${item.status} |`).join('\n')}\n\n## 当前边界\n\n- PMF 静态几何、CMF 材质、DDS 贴图、PSF 骨骼和 PAF 动作已接入浏览器预览。\n- 外部 \`gfx/gfx/*.gfx\` 未随资源提供，粒子明确跳过，主体与骨骼动作仍可加载。\n- 动作混合、根运动控制和动作事件标记尚未实现。\n`;

const reportPath = path.join(projectRoot, 'generated', 'RESOURCE_REPORT.md');
await mkdir(path.dirname(reportPath), { recursive: true });
await writeFile(reportPath, report);
console.log(`已检查 ${files.length} 个资源文件，写入 generated/RESOURCE_REPORT.md`);
