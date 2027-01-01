import { BlobPreconditionFailedError, del, get, put } from "@vercel/blob";
import type { Store, Stored } from "./store";

export interface BlobApi {
  get: typeof get;
  put: typeof put;
  del: typeof del;
}

export class BlobStore implements Store {
  constructor(
    private api: BlobApi = { get, put, del },
    private prefix = "nikothine-gateway/",
  ) {}

  async get(key: string): Promise<Stored | null> {
    const res = await this.api.get(this.prefix + key, {
      access: "private",
      useCache: false,
      // Compressed responses carry weak ETags that conditional writes reject.
      headers: { "accept-encoding": "identity" },
      abortSignal: AbortSignal.timeout(10_000),
    });
    if (!res) return null;
    if (res.statusCode !== 200) throw new Error("unexpected blob status");
    const etag = res.blob.etag?.replace(/^W\//, "");
    if (!etag) throw new Error("blob has no etag");
    return { body: await new Response(res.stream).text(), etag };
  }

  async cas(key: string, body: string, etag: string | null): Promise<boolean> {
    try {
      await this.api.put(this.prefix + key, body, {
        access: "private",
        addRandomSuffix: false,
        contentType: "application/json",
        cacheControlMaxAge: 60,
        abortSignal: AbortSignal.timeout(10_000),
        ...(etag === null ? { allowOverwrite: false } : { allowOverwrite: true, ifMatch: etag }),
      });
      return true;
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError) return false;
      // Creating over an existing blob has no dedicated error type.
      if (etag === null && (await this.get(key))) return false;
      throw e;
    }
  }

  async delete(key: string) {
    await this.api.del(this.prefix + key);
  }
}
