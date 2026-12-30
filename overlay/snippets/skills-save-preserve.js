async function lstatOrNull(fp) {
  try { return await fsp.lstat(fp); } catch (error) { if (error && error.code === "ENOENT") return null; throw error; }
}

async function assertSkillRegularFileOrAbsent(fp, label) {
  const st = await lstatOrNull(fp);
  if (!st) return false;
  if (st.isSymbolicLink()) throw new Error(`${label} 是符号链接，拒绝保存技能：${fp}`);
  if (!st.isFile()) throw new Error(`${label} 不是普通文件，拒绝保存技能：${fp}`);
  return true;
}

async function assertSkillDirectoryOrAbsent(fp, label) {
  const st = await lstatOrNull(fp);
  if (!st) return false;
  if (st.isSymbolicLink()) throw new Error(`${label} 是符号链接，拒绝保存技能：${fp}`);
  if (!st.isDirectory()) throw new Error(`${label} 不是目录，拒绝保存技能：${fp}`);
  return true;
}

export async function saveSkill(dshHome, id, content, description = "") {
  if (!validSkillName(id)) throw new Error(`invalid skill name: ${id}`);
  const parsed = parseSkillDocument(content);
  const desc = String(description || "").trim() || (parsed.ok ? parsed.description : "");
  const document = mergeSkillDocument(id, desc, String(content || ""));
  if (Buffer.byteLength(document, "utf8") > MAX_SKILL_BYTES) {
    throw new Error("skill too large (max 256KB)");
  }
  const check = parseSkillDocument(document);
  if (!check.ok) throw new Error(check.error);
  const root = skillsDir(dshHome);
  const canonicalDir = skillBundleDir(dshHome, id);
  const dest = skillBundleFile(dshHome, id);
  const flat = skillFlatFile(dshHome, id);
  assertInside(root, canonicalDir);
  assertInside(root, dest);
  assertInside(root, flat);

  /* #679：保存已有技能包只原位更新 SKILL.md，不能先删整棵目录。 */
  const canonicalDirExists = await assertSkillDirectoryOrAbsent(canonicalDir, "技能目录");
  await assertSkillRegularFileOrAbsent(dest, "SKILL.md");
  const flatExists = await assertSkillRegularFileOrAbsent(flat, "旧扁平技能文件");

  const existing = await readSkill(dshHome, id).catch(() => null);
  const existingDir = existing?.kind === "bundle" ? path.dirname(existing.path) : "";
  const isCanonicalBundle = existing?.kind === "bundle" && existingDir === canonicalDir;
  const isAliasBundle = existing?.kind === "bundle" && existingDir !== canonicalDir;

  if (isAliasBundle) {
    const dirStat = await lstatOrNull(existingDir);
    if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new Error(`异名技能目录不是普通目录，拒绝保存：${existingDir}`);
    }
    const fileStat = await lstatOrNull(existing.path);
    if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error(`异名技能 SKILL.md 不是普通文件，拒绝保存：${existing.path}`);
    }
    assertInside(root, existingDir);
    assertInside(root, existing.path);
    if (canonicalDirExists) {
      throw new Error(`技能 ${id} 同时存在异名目录 ${path.basename(existingDir)} 与规范目录 ${id}，拒绝保存`);
    }
    const backup = await backupExisting(dshHome, id);
    let moved = false;
    try {
      await fsp.rename(existingDir, canonicalDir);
      moved = true;
      await atomicWriteFile(dest, document);
    } catch (error) {
      if (moved) {
        try { await fsp.rename(canonicalDir, existingDir); }
        catch (restoreError) {
          try { await restoreSkillFromBackup(dshHome, id, backup); }
          catch (copyError) {
            console.warn("[dsh-purge] saveSkill restore failed:", copyError && copyError.message ? copyError.message : copyError);
          }
        }
      }
      throw error;
    }
    if (flatExists) await fsp.rm(flat, { force: true }).catch(() => {});
    return {
      id, path: dest, description: check.description, backup,
      size: Buffer.byteLength(document, "utf8"), content: document,
    };
  }

  if (isCanonicalBundle) {
    const backup = await backupExisting(dshHome, id);
    await atomicWriteFile(dest, document);
    if (flatExists) await fsp.rm(flat, { force: true }).catch(() => {});
    return {
      id, path: dest, description: check.description, backup,
      size: Buffer.byteLength(document, "utf8"), content: document,
    };
  }

  if (flatExists) {
    const backup = await backupExisting(dshHome, id);
    await fsp.mkdir(canonicalDir, { recursive: true });
    await atomicWriteFile(dest, document);
    await fsp.rm(flat, { force: true }).catch(() => {});
    return {
      id, path: dest, description: check.description, backup,
      size: Buffer.byteLength(document, "utf8"), content: document,
    };
  }

  await fsp.mkdir(canonicalDir, { recursive: true });
  await atomicWriteFile(dest, document);
  return {
    id, path: dest, description: check.description, backup: null,
    size: Buffer.byteLength(document, "utf8"), content: document,
  };
}
