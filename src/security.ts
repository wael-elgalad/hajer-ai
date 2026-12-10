const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
export async function sha256Hex(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2,'0')).join('');
}
export async function sign(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(value))));
}
export async function verifyMetaSignature(raw: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature?.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(raw)));
  const expected = [...digest].map(x => x.toString(16).padStart(2,'0')).join('');
  const supplied = signature.slice(7);
  if (expected.length !== supplied.length) return false;
  let diff = 0; for (let i=0;i<expected.length;i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0;
}
export async function createSession(email: string, secret: string): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({email, exp: Date.now()+7*24*60*60*1000})));
  return `${payload}.${await sign(payload,secret)}`;
}
export async function verifySession(token: string | null, secret: string): Promise<boolean> {
  if (!token) return false;
  const [payload, sig] = token.split('.'); if (!payload || !sig) return false;
  if (await sign(payload,secret) !== sig) return false;
  try { const data = JSON.parse(new TextDecoder().decode(fromB64url(payload))); return data.exp > Date.now(); } catch { return false; }
}
