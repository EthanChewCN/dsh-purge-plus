// repair-corrupt-surface.mjs — 修復舊版同會話回退留下的 corrupt 會話檔。
//
// 舊版在 turn/end 之後直接 append system/message(surfaceOp=replace)。format v4 把
// system/message 當成 step 事件，重啟讀檔會報「system/message does not match an open
// turn and step」。本工具把這些 out-of-step 的替換列移除，並把後續 seq 與所有
// seq 參照（sourceEventSeqs / surfaceOp / messageSeqs …）重新編號成連續序列，
// 最後用宿主相同的「標頭一個 zstd frame + 事件一個 zstd frame」格式寫回。
// 原檔會先備份成 session.v4.jsonl.zstd.bak-<timestamp>；舊回退的遮蔽效果會還原
// （模型可再看到那些舊訊息），需要時可用新版的「回退」按鈕重新做一次合法回退。
//
// 用法：
//   node scripts/repair-corrupt-surface.mjs            # 只掃描列出，不寫入（預設）
//   node scripts/repair-corrupt-surface.mjs --apply    # 備份原檔後改寫
//   node scripts/repair-corrupt-surface.mjs --apply --session <sessionId>

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

function parseArgs(argv) {
  const out = { apply: false, sessionId: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") out.apply = true;
    else if (arg === "--session" && argv[i + 1]) { out.sessionId = String(argv[i + 1]); i += 1; }
  }
  return out;
}

function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
}

function sessionFiles(root, onlyId) {
  const found = [];
  if (!fs.existsSync(root)) return found;
  for (const ws of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ws.isDirectory()) continue;
    const wsDir = path.join(root, ws.name);
    for (const entry of fs.readdirSync(wsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (onlyId && entry.name !== onlyId) continue;
      const fp = path.join(wsDir, entry.name, "session.v4.jsonl.zstd");
      if (fs.existsSync(fp)) found.push({ sessionId: entry.name, file: fp });
    }
  }
  return found;
}

/** 回傳需要修復的事件（不含標頭）；依 v4 規則追蹤 open turn / step。 */
export function findRogueSystemMessages(rows) {
  let openTurn = null;
  let openStep = null;
  const bad = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== "object" || row.type === "session") continue;
    if (row.type === "turn/start") openTurn = row.data?.turn ?? null;
    else if (row.type === "turn/end") { openTurn = null; openStep = null; }
    else if (row.type === "step/start") openStep = { turn: row.data?.turn, step: row.data?.step };
    else if (row.type === "step/end") openStep = null;
    else if (row.type === "system/message") {
      const turn = row.data?.turn;
      const step = row.data?.step;
      const ok = openStep !== null && openStep !== undefined
        && openTurn !== null && turn === openTurn && step === openStep.step && turn === openStep.turn;
      if (!ok) bad.push({ row, seq: row.seq, turn, step, surfaceOp: row.surfaceOp });
    }
  }
  return bad;
}

function remapEvent(event, remap) {
  const mapValue = (value) => {
    if (typeof value === "number") return remap(value, false);
    return value;
  };
  const mapArray = (value) => {
    if (!Array.isArray(value)) return value;
    return value.map((item) => mapValue(item)).filter((item) => item !== null);
  };
  if (Array.isArray(event.sourceEventSeqs)) event.sourceEventSeqs = mapArray(event.sourceEventSeqs);
  const data = event.data && typeof event.data === "object" ? event.data : null;
  if (data) {
    if (Array.isArray(data.messageSeqs)) data.messageSeqs = mapArray(data.messageSeqs);
    if (Array.isArray(data.shadowedSeqs)) data.shadowedSeqs = mapArray(data.shadowedSeqs);
    if (data.shadowedRange && typeof data.shadowedRange === "object") {
      for (const key of ["start", "end"]) {
        if (typeof data.shadowedRange[key] === "number") data.shadowedRange[key] = mapValue(data.shadowedRange[key]);
      }
    }
    if (typeof data.headerSeq === "number") data.headerSeq = mapValue(data.headerSeq);
    if (typeof data.sourceEventSeq === "number") data.sourceEventSeq = mapValue(data.sourceEventSeq);
  }
  if (event.surfaceOp && typeof event.surfaceOp === "object") {
    for (const key of ["startSeq", "endSeq"]) {
      if (typeof event.surfaceOp[key] === "number") event.surfaceOp[key] = mapValue(event.surfaceOp[key]);
    }
  }
  return event;
}

function repairFile(file, options) {
  const raw = fs.readFileSync(file);
  const text = zlib.zstdDecompressSync(raw).toString("utf8");
  const rows = text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  const header = rows.find((row) => row && row.type === "session");
  const events = rows.filter((row) => row && row.type !== "session");
  if (!header) throw new Error("missing session header row");
  const bad = findRogueSystemMessages(rows);
  if (!bad.length) return { repaired: 0, bad, total: events.length };
  if (!options.apply) return { repaired: 0, bad, total: events.length, dryRun: true };

  const removed = new Set(bad.map((b) => Number(b.seq)));
  const kept = events.filter((event) => !removed.has(Number(event.seq)));
  // 由舊 seq 對到新 seq；被移除的 seq 對不到（陣列參照會濾掉，純量參照直接報錯）。
  const oldToNew = new Map();
  let nextSeq = 0;
  for (const event of events) {
    if (removed.has(Number(event.seq))) continue;
    oldToNew.set(Number(event.seq), nextSeq);
    nextSeq += 1;
  }
  const remap = (value, allowMissing) => {
    const mapped = oldToNew.get(Number(value));
    if (mapped === undefined) {
      if (allowMissing) return null;
      throw new Error(`event reference ${value} points to a removed event`);
    }
    return mapped;
  };
  kept.forEach((event, index) => {
    event.seq = index;
    remapEvent(event, remap);
  });

  const zstdOptions = { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } };
  // 宿主格式：標頭單獨一個 zstd frame，事件各自成批（這裡合成一個事件 frame，結尾換行）。
  const headerFrame = zlib.zstdCompressSync(Buffer.from(JSON.stringify(header) + "\n", "utf8"), zstdOptions);
  const eventsFrame = zlib.zstdCompressSync(
    Buffer.from(kept.map((event) => JSON.stringify(event)).join("\n") + "\n", "utf8"),
    zstdOptions,
  );
  const backup = `${file}.bak-${Date.now()}`;
  fs.copyFileSync(file, backup);
  const tmp = `${file}.repair-${process.pid}.tmp`;
  fs.writeFileSync(tmp, Buffer.concat([headerFrame, eventsFrame]));
  fs.renameSync(tmp, file);
  return { repaired: bad.length, bad, total: kept.length, backup };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const root = path.join(dshHome(), "sessions");
  const files = sessionFiles(root, args.sessionId);
  let totalBad = 0;
  let totalRepaired = 0;
  for (const item of files) {
    let res;
    try {
      res = repairFile(item.file, args);
    } catch (err) {
      console.log(`[SKIP] ${item.sessionId}: ${String(err?.message || err)}`);
      continue;
    }
    if (!res.bad.length) continue;
    totalBad += res.bad.length;
    totalRepaired += res.repaired;
    console.log(`[${res.repaired ? "REPAIRED" : "DRY-RUN"}] ${item.sessionId}: ${res.bad.length} 個 out-of-step system/message`);
    for (const b of res.bad) {
      console.log(`  seq=${b.seq} turn=${b.turn} step=${b.step} surfaceOp=${JSON.stringify(b.surfaceOp || null)}`);
    }
    if (res.backup) console.log(`  backup: ${res.backup}`);
  }
  console.log(`sessions=${files.length} rogue=${totalBad} repaired=${totalRepaired}${args.apply ? "" : " (dry-run；加 --apply 才寫入)"}`);
}
