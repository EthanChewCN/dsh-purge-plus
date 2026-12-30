/**
 * 原子写/复制 —— 叶子层，不认识 core / desktop / 宿主。
 * 从 core.js 拆出来，用来打断 core → desktop → core 的循环依赖。
 * fs 走 hostFs（app.asar 还在时改写真实 resources/app）。
 */
import nodeFs from "node:fs";
import path from "node:path";
import { hostFs } from "./extract-asar.js";

const fs = hostFs;
const fsp = hostFs.promises;

export function isPermissionDenied(error, fp) {
  const code = String(error && error.code || "");
  if (code !== "EACCES" && code !== "EPERM") return false;
  if (process.platform === "win32") return false;
  if (!fp) return true;
  try {
    nodeFs.accessSync(path.dirname(fp), nodeFs.constants.W_OK);
    return false;
  } catch {
    return true;
  }
}

export function isLockError(error, fp) {
  const code = String(error && error.code || "");
  if (code === "EBUSY" || code === "EAGAIN") return true;
  if (code === "EPERM" || code === "EACCES") return !isPermissionDenied(error, fp);
  return false;
}

export function isRetryableWriteError(error, fp) {
  return isLockError(error, fp);
}

export function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepMsSync(ms) {
  const end = Date.now() + Math.max(0, Number(ms) || 0);
  while (Date.now() < end) { /* 写盘撞锁时短等，避免半文件 */ }
}

// H19:原子写。write-to-tmp + rename。目标被占用时改直写并重试，不把 EBUSY 当失败结束。
export function atomicWriteSync(fp, content, encoding = "utf8") {
  const dir = path.dirname(fp);
  fs.mkdirSync(dir, { recursive: true });
  let last = null;
  for (let i = 0; i < 12; i += 1) {
    const tmp = `${fp}.${process.pid}.${Date.now()}.${i}.tmp`;
    try {
      fs.writeFileSync(tmp, content, encoding);
      try {
        fs.renameSync(tmp, fp);
        return;
      } catch (error) {
        last = error;
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        if (!isLockError(error, fp)) throw error;
        try {
          fs.writeFileSync(fp, content, encoding);
          return;
        } catch (direct) {
          last = direct;
          if (!isLockError(direct, fp) || i === 11) throw last;
          sleepMsSync(80 * (i + 1));
        }
      }
    } catch (error) {
      last = error;
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      if (!isLockError(error, fp) || i === 11) throw error;
      sleepMsSync(80 * (i + 1));
    }
  }
  throw last || new Error("write failed");
}

export async function atomicWriteFile(fp, content, encoding = "utf8") {
  const dir = path.dirname(fp);
  await fsp.mkdir(dir, { recursive: true });
  // 保权限位：tmp 文件按 umask 落成 0644，rename 覆盖后原文件的 +x 丢失
  // （shim 启动器被改写成 -rw-r--r-- → permission denied）。写回前记住原 mode。
  let keepMode = 0;
  try { keepMode = fs.statSync(fp).mode & 0o777; } catch { /* 新文件无原 mode */ }
  const restoreMode = () => {
    if (!keepMode) return;
    // fsp 白名单没有 promises.chmod；hostFs.chmodSync 在同步白名单里，走它。
    try { fs.chmodSync(fp, keepMode); } catch { /* 尽力而为 */ }
  };
  let last = null;
  for (let i = 0; i < 12; i += 1) {
    const tmp = `${fp}.${process.pid}.${Date.now()}.${i}.tmp`;
    try {
      await fsp.writeFile(tmp, content, encoding);
      if (keepMode) { try { fs.chmodSync(tmp, keepMode); } catch { /* ignore */ } }
      try {
        await fsp.rename(tmp, fp);
        restoreMode();
        return;
      } catch (error) {
        last = error;
        try { await fsp.unlink(tmp); } catch { /* ignore */ }
        if (!isLockError(error, fp)) throw error;
        try {
          await fsp.writeFile(fp, content, encoding);
          return;
        } catch (direct) {
          last = direct;
          if (!isLockError(direct, fp) || i === 11) throw last;
          await sleepMs(80 * (i + 1));
        }
      }
    } catch (error) {
      last = error;
      try { await fsp.unlink(tmp); } catch { /* ignore */ }
      if (!isLockError(error, fp) || i === 11) throw error;
      await sleepMs(80 * (i + 1));
    }
  }
  throw last || new Error("write failed");
}

export async function atomicCopyFile(src, dst) {
  const dir = path.dirname(dst);
  await fsp.mkdir(dir, { recursive: true });
  let last = null;
  for (let i = 0; i < 12; i += 1) {
    const tmp = `${dst}.${process.pid}.${Date.now()}.${i}.copytmp`;
    try {
      await fsp.copyFile(src, tmp);
      try {
        await fsp.rename(tmp, dst);
        return;
      } catch (error) {
        last = error;
        try { await fsp.unlink(tmp); } catch { /* ignore */ }
        if (!isLockError(error, dst)) throw error;
        try {
          await fsp.copyFile(src, dst);
          return;
        } catch (direct) {
          last = direct;
          if (!isLockError(direct, dst) || i === 11) throw last;
          await sleepMs(80 * (i + 1));
        }
      }
    } catch (error) {
      last = error;
      try { await fsp.unlink(tmp); } catch { /* ignore */ }
      if (!isLockError(error, dst) || i === 11) throw error;
      await sleepMs(80 * (i + 1));
    }
  }
  throw last || new Error("copy failed");
}

/** 同步版。给 repairOfficialCliAfterUnpack 这种不能 await 的调用点用（#119）。 */
export function atomicCopyFileSync(src, dst) {
  const dir = path.dirname(dst);
  fs.mkdirSync(dir, { recursive: true });
  let last = null;
  for (let i = 0; i < 12; i += 1) {
    const tmp = `${dst}.${process.pid}.${Date.now()}.${i}.copytmp`;
    try {
      fs.copyFileSync(src, tmp);
      try {
        fs.renameSync(tmp, dst);
        return;
      } catch (error) {
        last = error;
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        if (!isLockError(error, dst)) throw error;
        try {
          fs.copyFileSync(src, dst);
          return;
        } catch (direct) {
          last = direct;
          if (!isLockError(direct, dst) || i === 11) throw last;
          sleepMsSync(80 * (i + 1));
        }
      }
    } catch (error) {
      last = error;
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      if (!isLockError(error, dst) || i === 11) throw error;
      sleepMsSync(80 * (i + 1));
    }
  }
  throw last || new Error("copy failed");
}
