import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import { sdkStreamMixin } from "@smithy/util-stream";
import { beforeEach, describe, expect, it } from "vitest";
import { envSchema } from "../src/env.ts";
import { S3Storage } from "../src/lib/storage.ts";

// The R2 storage class against a mocked S3 client: checks the requests it sends and
// how it reads responses. (It's checked against real R2 after deploy; see README.)
const s3 = mockClient(S3Client);
const storage = new S3Storage(new S3Client({ region: "auto" }), "site-log-photos");
const key = "6f1c2b0e-8a4d-4c1e-9f3a-2b7d5e8c1a90";

beforeEach(() => s3.reset());

describe("S3Storage", () => {
  it("puts the bytes under the photo id with their type", async () => {
    s3.on(PutObjectCommand).resolves({});
    await storage.put(key, Buffer.from("jpeg bytes"), "image/jpeg");
    const [call] = s3.commandCalls(PutObjectCommand);
    expect(call?.args[0].input).toEqual({
      Bucket: "site-log-photos",
      Key: key,
      Body: Buffer.from("jpeg bytes"),
      ContentType: "image/jpeg",
    });
  });

  it("returns the object as a stream with its size", async () => {
    const body = sdkStreamMixin(Readable.from([Buffer.from("jpeg bytes")]));
    s3.on(GetObjectCommand, { Bucket: "site-log-photos", Key: key }).resolves({ Body: body, ContentLength: 10 });
    const file = await storage.get(key);
    expect(file?.size).toBe(10);
    const chunks: Buffer[] = [];
    for await (const chunk of file!.stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("jpeg bytes");
  });

  it("returns null for a missing object", async () => {
    s3.on(GetObjectCommand).rejects(new NoSuchKey({ message: "missing", $metadata: {} }));
    expect(await storage.get(key)).toBeNull();
  });

  it("passes other errors on", async () => {
    s3.on(GetObjectCommand).rejects(new Error("AccessDenied"));
    await expect(storage.get(key)).rejects.toThrow("AccessDenied");
  });

  it("deletes by key", async () => {
    s3.on(DeleteObjectCommand).resolves({});
    await storage.delete(key);
    expect(s3.commandCalls(DeleteObjectCommand)[0]?.args[0].input).toEqual({ Bucket: "site-log-photos", Key: key });
  });

  it("refuses keys that aren't photo ids", async () => {
    await expect(storage.put("../secrets", Buffer.from("x"), "image/jpeg")).rejects.toThrow("Invalid storage key");
    expect(s3.calls()).toHaveLength(0);
  });
});

describe("photo storage settings", () => {
  const base = { DATABASE_URL: "postgres://x", JWT_SECRET: "x".repeat(32) };
  const r2 = { R2_ACCOUNT_ID: "a", R2_ACCESS_KEY_ID: "b", R2_SECRET_ACCESS_KEY: "c", R2_BUCKET: "d" };

  it("requires R2 in production", () => {
    expect(envSchema.safeParse({ ...base, NODE_ENV: "production" }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, NODE_ENV: "production", ...r2 }).success).toBe(true);
  });

  it("rejects a partial R2 setup", () => {
    expect(envSchema.safeParse({ ...base, R2_BUCKET: "d" }).success).toBe(false);
  });

  it("allows local disk in development", () => {
    expect(envSchema.safeParse(base).success).toBe(true);
  });
});
