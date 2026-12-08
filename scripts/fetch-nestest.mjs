#!/usr/bin/env node
/**
 * 下载 nestest 测试 ROM 与参考日志到 .tmp/nestest（不进 git）。
 *
 * 固定到具体 commit，避免上游 master 变动导致 CPU 基准悄悄漂移。
 * 缺这份资产时 packages/nes 的 nestest 用例会自动 skip。
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const COMMIT = "97720008e51db15dd281a2a1e64d4c65cf1bca4c";
const BASE = `https://raw.githubusercontent.com/christopherpow/nes-test-roms/${COMMIT}/other`;
const DEST = ".tmp/nestest";
const FILES = ["nestest.nes", "nestest.log"];

await mkdir(DEST, { recursive: true });

for (const file of FILES) {
  const url = `${BASE}/${file}`;
  process.stdout.write(`↓ ${url}\n`);

  const response = await fetch(url);
  if (!response.ok) {
    console.error(`下载失败：${file} (HTTP ${response.status})`);
    process.exit(1);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const target = join(DEST, file);
  await writeFile(target, bytes);
  process.stdout.write(`  ✓ ${target} (${bytes.byteLength} bytes)\n`);
}
