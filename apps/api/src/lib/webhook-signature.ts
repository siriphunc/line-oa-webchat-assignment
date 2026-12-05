import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyLineSignature(rawBody: Buffer, signature: string | undefined, channelSecret: string): boolean {
  if (!signature || !channelSecret || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;

  const expected = createHmac("sha256", channelSecret).update(rawBody).digest();
  const received = Buffer.from(signature, "base64");

  return received.length === expected.length && timingSafeEqual(received, expected);
}
