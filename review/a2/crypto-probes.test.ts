import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { SecretMaterial } from '../../packages/vault/src/secret-material.js';
import { encryptSecretVersion, decryptSecretVersion, dekAad, rewrapSecretVersion } from '../../packages/vault/src/crypto/aead.js';
import { LocalDevKms, type KmsProvider } from '../../packages/vault/src/crypto/kms.js';
import { CODE_ARGON2, newCode, findCode } from '../../packages/vault/src/owner-auth/codes.js';

describe('A2 independent envelope and KDF probes', () => {
  it('A2-03 exported rewrap helper wipes the unwrapped DEK on destination success and failure', async () => {
    for (const fail of [false, true]) {
      const source = LocalDevKms.ephemeral(), destination = LocalDevKms.ephemeral();
      let observed: Buffer | undefined;
      const witnessedSource: KmsProvider = { kind: source.kind, productionGrade: false, activeKekId: source.activeKekId,
        health: () => source.health(), wrap: (key, aad) => source.wrap(key, aad),
        unwrap: async (record, aad) => { observed = await source.unwrap(record, aad); return observed; } };
      const target: KmsProvider = { kind: destination.kind, productionGrade: false, activeKekId: destination.activeKekId,
        health: () => destination.health(), unwrap: (record, aad) => destination.unwrap(record, aad),
        wrap: async (key, aad) => { if (fail) throw new Error('synthetic KMS unavailable'); return destination.wrap(key, aad); } };
      const parts = { itemId: randomUUID(), ownerId: randomUUID(), version: 1 };
      const material = SecretMaterial.fromUtf8('synthetic A2 helper probe');
      try {
        const record = await encryptSecretVersion(source, material, parts);
        if (fail) await expect(rewrapSecretVersion(witnessedSource, target, record, parts)).rejects.toThrow('synthetic KMS unavailable');
        else {
          const rotated = await rewrapSecretVersion(witnessedSource, target, record, parts);
          expect(rotated.ciphertext.equals(record.ciphertext)).toBe(true);
          expect(rotated.nonce.equals(record.nonce)).toBe(true);
          const opened = await decryptSecretVersion(destination, rotated, parts);
          try { expect(opened.equals(material)).toBe(true); } finally { opened.dispose(); }
        }
        expect(observed?.length).toBe(32);
        expect(observed?.every((byte) => byte === 0)).toBe(true);
      } finally { material.dispose(); observed?.fill(0); }
    }
  });
  it('A2-03 K1 to K2 rewrap preserves ciphertext/nonce and still decrypts with item-owner-version AAD', async () => {
    const source = LocalDevKms.ephemeral(), destination = LocalDevKms.ephemeral();
    const parts = { itemId: randomUUID(), ownerId: randomUUID(), version: 1 };
    const material = SecretMaterial.fromUtf8(['synthetic-rewrap', randomUUID()].join('-'));
    let dek: Buffer | undefined;
    try {
      const record = await encryptSecretVersion(source, material, parts);
      dek = await source.unwrap({ kekId: record.kekId, ciphertext: record.wrappedDek }, dekAad(parts));
      const wrapped = await destination.wrap(dek, dekAad(parts));
      const rotated = { ...record, kekId: wrapped.kekId, wrappedDek: wrapped.ciphertext };
      expect(rotated.kekId).not.toBe(record.kekId);
      expect(rotated.ciphertext.equals(record.ciphertext)).toBe(true);
      expect(rotated.nonce.equals(record.nonce)).toBe(true);
      const opened = await decryptSecretVersion(destination, rotated, parts);
      try { expect(opened.equals(material)).toBe(true); } finally { opened.dispose(); }
      for (const changed of [{ ...parts, itemId: randomUUID() }, { ...parts, ownerId: randomUUID() }, { ...parts, version: 2 }])
        await expect(decryptSecretVersion(destination, rotated, changed)).rejects.toThrow();
    } finally { dek?.fill(0); material.dispose(); }
  });
  it('128 encryptions use 128 fresh DEKs and nonces; item/owner/version transplant and wrong KMS all fail', async () => {
    const kms = LocalDevKms.ephemeral(), keys = new Set<string>(), nonces = new Set<string>();
    const witness: KmsProvider = { kind: 'test-fake', productionGrade: false, activeKekId: kms.activeKekId,
      health: () => kms.health(), unwrap: (record, aad) => kms.unwrap(record, aad),
      wrap: async (key, aad) => { keys.add(key.toString('hex')); return kms.wrap(key, aad); } };
    const material = SecretMaterial.fromUtf8(['synthetic-a2', randomUUID()].join('-'));
    const parts = { itemId: randomUUID(), ownerId: randomUUID(), version: 1 };
    try {
      for (let i=0;i<128;i++) {
        const record = await encryptSecretVersion(witness, material, parts);
        nonces.add(record.nonce.toString('hex'));
        const opened = await decryptSecretVersion(kms, record, parts);
        expect(opened.equals(material)).toBe(true); opened.dispose();
        if (i !== 0) continue;
        for (const changed of [{ ...parts, itemId: randomUUID() }, { ...parts, ownerId: randomUUID() }, { ...parts, version: 2 }])
          await expect(decryptSecretVersion(kms, record, changed)).rejects.toThrow();
        await expect(decryptSecretVersion(LocalDevKms.ephemeral(), record, parts)).rejects.toThrow();
      }
      expect(keys.size).toBe(128); expect(nonces.size).toBe(128);
    } finally { material.dispose(); keys.clear(); }
  });

  it('benchmarks Argon2id 64MiB/t3/p1, random 128-bit salts; correct code verifies and wrong code refuses', async () => {
    expect(CODE_ARGON2).toEqual({ memorySize: 65_536, iterations: 3, parallelism: 1, hashLength: 32 });
    const timings: number[] = [], salts = new Set<string>();
    for (let i=0;i<3;i++) {
      const before = performance.now(), result = await newCode(); timings.push(Math.round(performance.now()-before));
      salts.add(result.hash.split('$')[4]!);
      expect(result.hash.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
      const row = { id: result.id, hash: result.hash, memberId: randomUUID(), createdAt: new Date().toISOString(), usedAt: null };
      expect(await findCode([row], result.code)).toBe(row);
      expect(await findCode([row], result.code.slice(0,-1) + (result.code.endsWith('A') ? 'B' : 'A'))).toBeNull();
    }
    expect(salts.size).toBe(3);
    await writeFile(new URL('./results/argon2-benchmark.json', import.meta.url), JSON.stringify({ parameters: CODE_ARGON2, hashMilliseconds: timings, hardwareScope: 'this review host under concurrent workload; not a staging performance guarantee' }, null, 2));
  });
});
