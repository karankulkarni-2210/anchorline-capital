import { pbkdf2Sync, createHmac, createHash, randomBytes } from "node:crypto";

/** Postgres SCRAM-SHA-256 verifier (RFC 5802/7677 as stored in pg_authid). Lets a role get a password without the
 *  plaintext ever reaching the database or this conversation. ASCII passwords only (SASLprep is identity for them). */
export function scramVerifier(password: string, salt = randomBytes(16), iterations = 4096) {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const storedKey = createHash("sha256").update(clientKey).digest();
  const serverKey = createHmac("sha256", salted).update("Server Key").digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey.toString("base64")}:${serverKey.toString("base64")}`;
}
