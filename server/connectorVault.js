import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { access, constants, link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Mount a read-only platform secret here, or a persistent directory where the
// first explicit save can create one. Keep it separate from the SQL backup.
export function connectorVault(directory = join(import.meta.dirname, "..", ".dataocean")) {
  const file = join(directory, "connectors.key");
  async function key(create) {
    let data;
    try {
      data = await readFile(file);
    } catch (error) {
      if (!create || error.code !== "ENOENT") throw error;
      // In production the operator must provision the file or volume. Never
      // silently create an ephemeral key inside a replacement app container.
      if (process.env.NODE_ENV !== "production") await mkdir(directory, { recursive: true, mode: 0o700 });
      const tmp = join(directory, randomUUID());
      await writeFile(tmp, randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx", flush: true });
      try {
        // Publish a complete file once, even if two processes initialize it.
        await link(tmp, file);
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
      } finally {
        await unlink(tmp);
      }
      data = await readFile(file);
    }
    const encoded = data.toString("utf8").trim();
    const keyBytes = Buffer.from(encoded, "base64");
    if (keyBytes.length !== 32 || keyBytes.toString("base64") !== encoded) throw new Error("Invalid connector key");
    return keyBytes;
  }
  return {
    async state() {
      try {
        await key(false);
        return "ready";
      } catch (error) {
        if (error.code === "ENOENT") {
          if (process.env.NODE_ENV !== "production") return "uninitialized";
          try {
            await access(directory, constants.W_OK);
            return "uninitialized";
          } catch {
            return "unavailable";
          }
        }
        return "unavailable";
      }
    },
    async seal(context, value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", await key(true), iv);
      cipher.setAAD(Buffer.from(context));
      const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    async open(context, sealed) {
      const cipher = createDecipheriv("aes-256-gcm", await key(false), sealed.subarray(0, 12));
      cipher.setAAD(Buffer.from(context));
      cipher.setAuthTag(sealed.subarray(12, 28));
      return JSON.parse(Buffer.concat([cipher.update(sealed.subarray(28)), cipher.final()]).toString("utf8"));
    },
  };
}
