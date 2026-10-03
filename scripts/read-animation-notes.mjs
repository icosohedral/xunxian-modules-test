import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function readAnimationNotes(root) {
  const animationNotes = new TextDecoder('gb18030').decode(await readFile(path.join(root, 'docs', 'spr_list.txt')));
  const actionPrefixNotes = JSON.parse(await readFile(path.join(root, 'docs', 'action-prefix-notes.json'), 'utf8'));
  const animationLabels = {};
  for (const line of animationNotes.split(/\r?\n/)) {
    const [index, name, , , description, qualifier] = line.split('\t');
    if (!/^\d+$/.test(index ?? '') || !name || animationLabels[name]) continue;
    const label = [description, qualifier].filter(Boolean).join(' · ');
    if (label) animationLabels[name] = label;
  }
  return { animationLabels, actionPrefixNotes };
}
