import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { HttpError } from "../lib/errors.js";

// Knowledge files edited in the app. They aren't in git, so every save keeps the old file in knowledge/.history/.

const normalize = (raw) => String(raw).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");

/** The version of a file's text, as the pages send it back with a save: the hash of it with LF and no BOM. */
export const versionOf = (raw) => createHash("sha1").update(normalize(raw)).digest("hex");

/** A file's text as `body` (LF line endings, no BOM), and `restore` to put them back. */
export async function readEditable(path) {
  let raw;
  try { raw = await readFile(path, "utf8"); } catch { throw new HttpError(404, "That knowledge file is missing. Reload the page."); }
  const bom = raw.startsWith("\uFEFF");
  const crlf = raw.includes("\r\n");
  return { raw, body: normalize(raw), restore: (s) => (bom ? "\uFEFF" : "") + (crlf ? s.replace(/\n/g, "\r\n") : s) };
}

/** How the names of a file's copies in knowledge/.history/ start. */
export const backupPrefix = (file) => `${file.replace(/[\\/]/g, "__")}.`;

/** Copies the old file to knowledge/.history/, then writes the new one. Returns the copy's file name. */
export async function writeWithBackup(dir, file, raw, next) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `${backupPrefix(file)}${stamp}.bak`;
  const backup = join(dir, ".history", name);
  await mkdir(dirname(backup), { recursive: true });
  await writeFile(backup, raw, "utf8");
  await writeFile(join(dir, file), next, "utf8");
  return name;
}
