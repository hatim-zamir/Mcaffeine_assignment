const crypto = require('crypto');

function deriveAesKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest();
}

function encryptSecretObject(obj, rawKey) {
  const key = deriveAesKey(rawKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(obj);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptSecretObject(tokenString, rawKey) {
  const [ivB64, tagB64, encB64] = String(tokenString).split('.');
  if (!ivB64 || !tagB64 || !encB64) {
    throw new Error('Malformed encrypted credential payload.');
  }
  const key = deriveAesKey(rawKey);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encB64, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8'));
}

function verifyHmacBase64(rawBuffer, signatureHeader, secret) {
  if (!secret || !signatureHeader || !Buffer.isBuffer(rawBuffer)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBuffer).digest('base64');
  const a = Buffer.from(String(signatureHeader).trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyGitHubSha256(rawBuffer, signatureHeader, secret) {
  if (!secret || !signatureHeader || !Buffer.isBuffer(rawBuffer)) return false;
  const digest = crypto.createHmac('sha256', secret).update(rawBuffer).digest('hex');
  const expected = `sha256=${digest}`;
  const a = Buffer.from(String(signatureHeader).trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  encryptSecretObject,
  decryptSecretObject,
  verifyHmacBase64,
  verifyGitHubSha256,
};
