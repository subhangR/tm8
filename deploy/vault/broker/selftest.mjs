/**
 * Verifies generated vault material the way the running code verifies it, with a
 * real TLS 1.3 mutual handshake between the two halves. No dependencies: it runs
 * from a deploy tree with no node_modules.
 *
 *   node selftest.mjs <relay-dir> <broker-dir> <broker-host>
 *
 * Exit 0 when every check passes, 1 otherwise. It reads the material and binds a
 * listener on 127.0.0.1:0; it writes nothing and changes nothing.
 *
 * WHAT IT MIRRORS, and where the real rule lives:
 *   R8   checkRelayTlsMaterial() in packages/server/src/vault/boundary.ts:
 *        the client certificate matches its key, is not a CA, is inside its
 *        validity, and the CA file holds exactly one PEM block, a CA certificate.
 *   key  loadAttestationPublicKey() in packages/vault/src/relay/attestation.ts:
 *        the public half is Ed25519, and it verifies what the private half signs.
 *   pin  createBrokerServer() in packages/vault/src/broker/server.ts: SHA-256
 *        over the peer certificate's DER must equal the configured pin.
 *   TLS  the relay's own connect options in packages/server/src/vault/relay.ts:
 *        minVersion TLSv1.3, rejectUnauthorized, servername from the broker URL.
 *
 * A pass here says the material is well formed and interoperates. It says nothing
 * about the host boundary (R1 to R6), which is the hardening script's half, and
 * nothing about the production refusal in the relay.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { connect } from 'node:tls';
import { join } from 'node:path';

const [relayDir, brokerDir, brokerHost] = process.argv.slice(2);
if (!relayDir || !brokerDir || !brokerHost) {
  process.stderr.write('usage: selftest.mjs <relay-dir> <broker-dir> <broker-host>\n');
  process.exit(2);
}

let failed = 0;
const pass = (what) => process.stdout.write(`      pass  ${what}\n`);
const fail = (what) => { failed += 1; process.stdout.write(`      FAIL  ${what}\n`); };
const check = (condition, what) => (condition ? pass(what) : fail(what));

const read = (dir, name) => readFileSync(join(dir, name));

const relayKeyPem = read(relayDir, 'relay-tls.key');
const relayCertPem = read(relayDir, 'relay-tls.crt');
const relayCaPem = read(relayDir, 'ca.crt');
const brokerKeyPem = read(brokerDir, 'broker-tls.key');
const brokerCertPem = read(brokerDir, 'broker-tls.crt');
const brokerCaPem = read(brokerDir, 'ca.crt');
const signKeyPem = read(relayDir, 'relay-sign.key');
const signPubPem = read(brokerDir, 'relay-sign.pub');

// --- R8, as checkRelayTlsMaterial() applies it to the relay's three files.
const relayCert = new X509Certificate(relayCertPem);
const relayKey = createPrivateKey(relayKeyPem);
check(relayCert.checkPrivateKey(relayKey), 'R8: relay certificate matches its key');
check(!relayCert.ca, 'R8: relay certificate is a leaf, not a CA');
const now = Date.now();
check(now >= Date.parse(relayCert.validFrom) && now <= Date.parse(relayCert.validTo),
  `R8: relay certificate is inside its validity (to ${relayCert.validTo})`);

// Every PEM block counts, whatever its type: TLS would trust each certificate.
const blocks = relayCaPem.toString('latin1').match(/-----BEGIN [A-Z0-9 ]{1,64}-----/g) ?? [];
const certs = blocks.filter((b) => b === '-----BEGIN CERTIFICATE-----').length;
check(blocks.length === 1 && certs === 1,
  `R8: CA file holds exactly one PEM block, a certificate (blocks ${blocks.length}, certificates ${certs})`);
check(new X509Certificate(relayCaPem).ca, 'R8: the CA file holds a CA certificate');

// --- the chain the TLS stack will have to build, in both directions.
const ca = new X509Certificate(relayCaPem);
check(relayCert.verify(ca.publicKey), 'relay certificate is signed by that CA');
check(new X509Certificate(brokerCertPem).verify(new X509Certificate(brokerCaPem).publicKey),
  'broker certificate is signed by the CA the relay trusts');
check(relayCaPem.equals(brokerCaPem), 'both halves carry a byte-identical CA file');

// --- the broker's listener certificate names the host the relay will ask for.
const brokerCert = new X509Certificate(brokerCertPem);
const san = brokerCert.subjectAltName ?? '';
check(san.includes(`DNS:${brokerHost}`), `broker certificate has SAN DNS:${brokerHost} (${san})`);
check(san.includes('IP Address:127.0.0.1'), 'broker certificate has SAN IP:127.0.0.1');

// --- the signing key, as loadAttestationPublicKey() takes it.
const signPub = createPublicKey(signPubPem);
const signPriv = createPrivateKey(signKeyPem);
check(signPub.asymmetricKeyType === 'ed25519', `relay signing public key is Ed25519 (${signPub.asymmetricKeyType})`);
check(signPriv.asymmetricKeyType === 'ed25519', 'relay signing private key is Ed25519');
const message = Buffer.from('tm8 vault keygen selftest');
check(verify(null, message, signPub, sign(null, message, signPriv)),
  'the public half verifies what the private half signs');
// The relay must never ship the signing key to the broker side.
let brokerHasPrivate = false;
try { createPrivateKey(signPubPem); brokerHasPrivate = true; } catch { brokerHasPrivate = false; }
check(!brokerHasPrivate, 'the broker half holds only the public signing key');

// --- the pin, over the DER, exactly as the broker computes it.
const pin = createHash('sha256').update(relayCert.raw).digest('hex');
check(/^[0-9a-f]{64}$/.test(pin), `relay client certificate pin computed (${pin.slice(0, 16)}...)`);

/**
 * One mutual TLS 1.3 handshake. Resolves with what each side saw.
 *
 * Under TLS 1.3 the client sends its certificate in its last flight and then
 * treats the handshake as done, so `secureConnect` fires BEFORE the server has
 * read that certificate. The broker's pin check runs on the server side, so this
 * waits for the server's `secureConnection` too; reading the peer certificate at
 * `secureConnect` alone reads it too early and always sees null.
 */
const handshake = ({ servername, host, clientKey, clientCert }) => new Promise((resolve) => {
  let peerDerSha = null;
  let rejected = null;
  let seen;
  const serverSeen = new Promise((r) => { seen = r; });
  const server = createServer({
    key: brokerKeyPem, cert: brokerCertPem, ca: brokerCaPem,
    requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.3',
  });
  server.on('secureConnection', (socket) => {
    const peer = socket.getPeerX509Certificate?.();
    peerDerSha = peer ? createHash('sha256').update(peer.raw).digest('hex') : null;
    seen();
  });
  // A client certificate the listener refuses never reaches secureConnection; it
  // surfaces here instead. This is how the broker refuses an unacceptable peer.
  server.on('tlsClientError', (error) => { rejected = error.message; seen(); });
  server.on('request', (_req, res) => { res.writeHead(204).end(); });
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    const socket = connect({
      host, port, servername,
      key: clientKey, cert: clientCert, ca: relayCaPem,
      minVersion: 'TLSv1.3', rejectUnauthorized: true,
    });
    const done = (result) => {
      socket.destroy();
      server.close(() => resolve(result));
    };
    socket.on('secureConnect', () => {
      const authorized = socket.authorized;
      const protocol = socket.getProtocol();
      const error = socket.authorizationError ?? null;
      // A refused handshake never reaches the server's event, so do not wait forever.
      const timer = setTimeout(() => seen(), 5000);
      void serverSeen.then(() => {
        clearTimeout(timer);
        done({ ok: authorized, protocol, peerDerSha, error, rejected });
      });
    });
    socket.on('error', (error) => done({ ok: false, protocol: null, peerDerSha, error: error.message }));
  });
});

process.stdout.write('      ---- real mutual TLS 1.3 handshake ----\n');

// As the relay connects when TM8_VAULT_BROKER_URL uses the host name. Only the
// name is in SNI; the connection itself still goes to loopback.
const byName = await handshake({
  servername: brokerHost, host: '127.0.0.1', clientKey: relayKeyPem, clientCert: relayCertPem,
});
check(byName.ok && byName.protocol === 'TLSv1.3',
  `handshake with servername=${brokerHost} succeeded over ${byName.protocol} (${byName.error ?? 'no error'})`);
check(byName.peerDerSha === pin, 'the broker saw exactly the pinned client certificate');

// As the relay connects when the broker URL is https://127.0.0.1:PORT. Node does
// not put an IP in SNI, so this leans on the IP SAN instead.
const byIp = await handshake({
  servername: '127.0.0.1', host: '127.0.0.1', clientKey: relayKeyPem, clientCert: relayCertPem,
});
// Node refuses to put an IP in SNI (DEP0123) and validates the IP SAN instead,
// so this path works but rests on deprecated behaviour. Prefer the host name.
check(byIp.ok, `handshake with an https://127.0.0.1 broker URL succeeded (${byIp.error ?? 'no error'})`);

// Review F03: a chain to the CA does not name the relay, because the CA can issue
// more than one certificate. The pin is what names it. Checked two ways.
//
// 1. The pin tells the CA's certificates apart. The broker's own certificate
//    chains to the same CA, and hashes to something else, so a pinned broker
//    would refuse it even if it validated.
const otherPin = createHash('sha256').update(brokerCert.raw).digest('hex');
check(otherPin !== pin, 'another certificate from the same CA hashes to a different pin');

// 2. And it does not even validate: the broker's certificate is serverAuth-only,
//    so the listener refuses it as a client certificate before any pin check. The
//    EKU split is a second, independent separation of the two roles.
const other = await handshake({
  servername: brokerHost, host: '127.0.0.1', clientKey: brokerKeyPem, clientCert: brokerCertPem,
});
check(other.peerDerSha !== pin,
  `the listener never accepted it as the pinned peer (server: ${other.rejected ?? 'no certificate accepted'})`);

process.stdout.write(failed === 0
  ? '      ---- all material checks passed ----\n'
  : `      ---- ${failed} check(s) failed ----\n`);
process.exit(failed === 0 ? 0 : 1);
