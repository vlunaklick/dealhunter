import type { Hunt } from "./types";

// Hunts outlive a single session (schedules re-check them), so they need
// storage outside the session. Vercel Blob in production, a local JSON
// directory under `eve dev`.

interface Backend {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

const fileBackend = (): Backend => {
  const dir = process.env.DEALHUNTER_DATA_DIR ?? ".data";
  return {
    async get(key) {
      const { readFile } = await import("node:fs/promises");
      try {
        return await readFile(`${dir}/${key}`, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async put(key, value) {
      const { mkdir, writeFile } = await import("node:fs/promises");
      const path = `${dir}/${key}`;
      await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
      await writeFile(path, value);
    },
    async list(prefix) {
      const { readdir } = await import("node:fs/promises");
      try {
        const names = await readdir(`${dir}/${prefix}`);
        return names.map((name) => `${prefix}${name}`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
    },
  };
};

const blobBackend = (): Backend => ({
  async get(key) {
    const { head } = await import("@vercel/blob");
    try {
      const meta = await head(key);
      const res = await fetch(`${meta.url}?v=${Date.now()}`, { cache: "no-store" });
      return res.ok ? await res.text() : null;
    } catch (error) {
      if ((error as Error).name === "BlobNotFoundError") return null;
      throw error;
    }
  },
  async put(key, value) {
    const { put } = await import("@vercel/blob");
    await put(key, value, {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 0,
    });
  },
  async list(prefix) {
    const { list } = await import("@vercel/blob");
    const { blobs } = await list({ prefix });
    return blobs.map((blob) => blob.pathname);
  },
});

const backend = (): Backend =>
  process.env.BLOB_READ_WRITE_TOKEN ? blobBackend() : fileBackend();

const huntKey = (id: string) => `hunts/${id}.json`;
const pageKey = (url: string) => `pages/${hashUrl(url)}.txt`;

export function hashUrl(url: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < url.length; i++) {
    const ch = url.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export async function loadHunt(id: string): Promise<Hunt | null> {
  const raw = await backend().get(huntKey(id));
  return raw ? (JSON.parse(raw) as Hunt) : null;
}

export async function requireHunt(id: string): Promise<Hunt> {
  const hunt = await loadHunt(id);
  if (!hunt) throw new Error(`No hunt with id "${id}". Call start_hunt first.`);
  return hunt;
}

export async function saveHunt(hunt: Hunt): Promise<void> {
  await backend().put(huntKey(hunt.id), JSON.stringify(hunt));
}

export async function listHuntIds(): Promise<string[]> {
  const keys = await backend().list("hunts/");
  return keys.map((key) => key.replace(/^hunts\//, "").replace(/\.json$/, ""));
}

/** The page text an offer was judged against, so quotes can be re-checked. */
export async function savePageText(url: string, text: string): Promise<void> {
  await backend().put(pageKey(url), text);
}

export async function loadPageText(url: string): Promise<string | null> {
  return backend().get(pageKey(url));
}
