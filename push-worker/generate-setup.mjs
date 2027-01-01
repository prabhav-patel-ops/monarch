// Run only on a trusted, private computer. Redirect to a chmod 600 ignored file.
// This prints fresh secrets; never commit or paste the output in public.
const ec = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
const jwk = await crypto.subtle.exportKey("jwk",ec.privateKey);
const code = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
process.stdout.write(JSON.stringify({ VAPID_PRIVATE_JWK: JSON.stringify(jwk), ENROLLMENT_CODE: code },null,2)+"\n");
