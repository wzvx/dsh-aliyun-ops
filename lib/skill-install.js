// lib/skill-install.js — managed self-install of skill/SKILL.md into the user
// skills root. Pure fs logic: NO DSH APIs here — index.js resolves the two
// paths at runtime (srcFile = plugin's own skill/SKILL.md, dstDir = user
// skills root, e.g. ~/.dsh/skills; overridable via the skillsDir config so
// tests can point elsewhere).
//
// Contract: syncSkill({ srcFile, dstDir, version, log })
//   → 'installed' | 'updated' | 'skipped-foreign' | 'failed:<msg>'
// NEVER throws — every fs/parse error returns 'failed:<msg>'.
//
// Managed marker: exact line `<!-- dsh-aliyun-managed:${version} -->`, the
// LAST line of SKILL.md. Ownership is a CONTAINS check over the whole dst
// text (a first-line check would misclassify our own freshly installed file
// as foreign on re-sync — frontmatter occupies line 1). Any marker version
// counts as ours; dst WITHOUT the marker → user hand-edited → leave untouched
// ('skipped-foreign'; removing the marker is how a user opts out).

import fs from 'node:fs/promises';
import path from 'node:path';

const MARKER_RE = /(^|\n)<!-- dsh-aliyun-managed:[^>]*-->(\s|$)/;

function skillNameFromFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const line = /^[ \t]*name[ \t]*:[ \t]*(.+?)[ \t]*$/m.exec(m[1]);
  if (!line) return null;
  let name = line[1];
  if (
    (name.startsWith('"') && name.endsWith('"') && name.length >= 2) ||
    (name.startsWith("'") && name.endsWith("'") && name.length >= 2)
  ) {
    name = name.slice(1, -1);
  }
  if (!name || /[\\/]/.test(name) || name === '.' || name === '..') return null;
  return name;
}

export async function syncSkill({ srcFile, dstDir, version, log = () => {} }) {
  try {
    if (!srcFile || !dstDir || !version) {
      return 'failed:syncSkill requires srcFile, dstDir and version';
    }
    const src = await fs.readFile(srcFile, 'utf8');

    const name = skillNameFromFrontmatter(src);
    if (!name) return `failed:could not read frontmatter name: from ${srcFile}`;
    if (!MARKER_RE.test(src)) {
      return `failed:bundled SKILL.md lacks its managed marker line (${srcFile})`;
    }

    const dstFile = path.join(dstDir, name, 'SKILL.md');

    let dst = null;
    try {
      dst = await fs.readFile(dstFile, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }

    if (dst === null) {
      await fs.mkdir(path.dirname(dstFile), { recursive: true });
      await fs.writeFile(dstFile, src, 'utf8');
      return 'installed';
    }

    if (!MARKER_RE.test(dst)) {
      log(
        `aliyun-ops: skipped skill install — ${dstFile} exists without our managed marker `,
      );
      return 'skipped-foreign';
    }

    await fs.mkdir(path.dirname(dstFile), { recursive: true });
    await fs.writeFile(dstFile, src, 'utf8');
    return 'updated';
  } catch (err) {
    return `failed:${err && err.message ? err.message : String(err)}`;
  }
}
