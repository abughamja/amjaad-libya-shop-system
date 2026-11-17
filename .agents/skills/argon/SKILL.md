---
name: argon
description: "Implement RFC 9106 Argon2 / Argon2id cryptographic password hashing, verification, parameter tuning, and zero-downtime bcrypt-to-Argon2id migration in TypeScript/Node.js and Python backends. Use when hardening authentication, storing credentials, auditing password hashing, or configuring Argon2id."
category: security
risk: safe
source: https://github.com/tangledgroup/tangled-skills/tree/main/misc/argon2-25-1-0
source_type: community
license: MIT
metadata:
  version: "1.0.0"
  rfc: "RFC 9106"
---

# Argon / Argon2id Password Hashing & Credential Security

Comprehensive guide for implementing **Argon2id** (winner of the Password Hashing Competition and standardized in [IETF RFC 9106](https://www.rfc-editor.org/rfc/rfc9106.html)) across **TypeScript / Node.js** (`argon2`, `@node-rs/argon2`) and **Python** (`argon2-cffi`), including seamless migration from legacy `bcrypt` / `PBKDF2` hashes.

## When to Use This Skill

- Implementing user password hashing and verification in Node.js, TypeScript, Electron, or Python applications
- Upgrading or migrating existing `bcrypt` / `bcryptjs` (`$2a$`, `$2b$`) password hashes to `Argon2id` (`$argon2id$`) without forcing password resets
- Selecting and benchmarking memory cost (`m`), time cost (`t`), and parallelism (`p`) parameters per RFC 9106 and OWASP recommendations
- Bundling native Argon2 modules safely in `esbuild`, Vite, or Electron (`external: ["argon2", "@node-rs/argon2"]`)
- Auditing authentication code for weak hashing, salt reuse, or timing side-channels

---

## Core Concepts (RFC 9106)

### Variants — Always Prefer `Argon2id`

| Variant | Memory Access | Side-Channel Resistance | GPU Cracking Resistance | Recommended Use |
|---|---|---|---|---|
| **Argon2id** | Hybrid (1st pass independent, later passes dependent) | High | High | **Default for all password hashing & key derivation (RFC 9106 mandatory)** |
| **Argon2i** | Data-independent | High | Moderate | Legacy side-channel-sensitive environments |
| **Argon2d** | Data-dependent | Low | Highest | Cryptocurrencies / backend KDFs with zero side-channel exposure |

### Encoded PHC String Format

Argon2 outputs a self-contained PHC string storing variant, version, parameters, random cryptographic salt, and hash:

```text
$argon2id$v=19$m=65536,t=3,p=4$<base64-salt>$<base64-hash>
```

- **Never** generate static salts or store salts in a separate column — Argon2 generates a CSPRNG 16-byte salt automatically per hash.
- **Never** truncate passwords at 72 bytes (unlike `bcrypt`, Argon2 hashes the full UTF-8 password buffer; still enforce a sensible upper input limit like `1024` bytes to prevent DoS).

### Recommended Parameter Profiles

| Profile | Memory (`m`) | Iterations (`t`) | Parallelism (`p`) | Target Environment |
|---|---|---|---|---|
| **OWASP Minimum Baseline** | `19456` KiB (19 MiB) | `2` | `1` | Constrained cloud containers / serverless |
| **RFC 9106 Second Recommended (Standard)** | `65536` KiB (64 MiB) | `3` | `4` | Standard servers & desktop apps (~40–60 ms) |
| **RFC 9106 First Recommended (High Security)** | `2097152` KiB (2 GiB) | `1` | `4` | High-security dedicated auth nodes |

---

## TypeScript / Node.js Implementation

### 1. Using `argon2` (Node-API Native Bindings)

```typescript
import argon2 from "argon2";

const ARGON2_OPTIONS: argon2.Options & { raw?: false } = {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,       // 3 iterations
  parallelism: 4,    // 4 lanes
  hashLength: 32,    // 32-byte digest
};

export async function hashPassword(password: string): Promise<string> {
  if (Buffer.byteLength(password, "utf8") > 1024) {
    throw new Error("Password exceeds maximum allowed length");
  }
  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  if (!storedHash || Buffer.byteLength(password, "utf8") > 1024) {
    return false;
  }
  try {
    return await argon2.verify(storedHash, password);
  } catch {
    return false;
  }
}

export function needsRehash(storedHash: string): boolean {
  if (!storedHash.startsWith("$argon2id$")) return true;
  return argon2.needsRehash(storedHash, ARGON2_OPTIONS);
}
```

### 2. Zero-Downtime `bcrypt` → `Argon2id` Opportunistic Migration

When upgrading an existing database that stores `bcrypt` (`$2a$`, `$2b$`, `$2y$`) hashes, verify against the prefix and transparently upgrade the hash on successful login:

```typescript
import argon2 from "argon2";
import bcrypt from "bcryptjs";

export async function verifyAndUpgradePassword(
  storedHash: string,
  plainPassword: string,
  onUpgradeHash?: (newHash: string) => Promise<void>,
): Promise<boolean> {
  // 1. Modern Argon2 hash
  if (storedHash.startsWith("$argon2")) {
    const valid = await verifyPassword(storedHash, plainPassword);
    if (valid && onUpgradeHash && needsRehash(storedHash)) {
      const upgraded = await hashPassword(plainPassword);
      await onUpgradeHash(upgraded);
    }
    return valid;
  }

  // 2. Legacy bcrypt hash ($2a$, $2b$, $2y$)
  if (/^\$2[aby]\$/.test(storedHash)) {
    const valid = await bcrypt.compare(plainPassword, storedHash);
    if (valid && onUpgradeHash) {
      const upgraded = await hashPassword(plainPassword);
      await onUpgradeHash(upgraded);
    }
    return valid;
  }

  return false;
}
```

### 3. Bundling with `esbuild` & Electron

Native Node addons (`argon2`, `@node-rs/argon2`) contain `.node` binaries and **must** be marked `external` in `esbuild` so Node loads them from `node_modules` at runtime:

```javascript
await esbuild({
  bundle: true,
  platform: "node",
  external: ["argon2", "@node-rs/argon2"],
});
```

For Electron desktop apps targeting a specific OS/arch (e.g. `win32-x64`), ensure native prebuilds match the Electron/Node ABI or run `electron-rebuild` when loading inside the Electron main process (if spawned as a standalone Node child process, standard Node prebuilds work directly).

---

## Python Implementation (`argon2-cffi` 25.x)

```python
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError

ph = PasswordHasher()  # Defaults to RFC 9106 Low-Memory Argon2id (m=65536, t=3, p=4)

def hash_password(password: str) -> str:
    return ph.hash(password)

def verify_and_rehash(stored_hash: str, password: str, save_new_hash=None) -> bool:
    try:
        ph.verify(stored_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False

    if save_new_hash and ph.check_needs_rehash(stored_hash):
        save_new_hash(ph.hash(password))
    return True
```

---

## Security Checklist

- **MUST** use `Argon2id` (`argon2.argon2id` / `Type.ID`) unless a specific cryptographic threat model dictates otherwise.
- **MUST** allow the library to generate a fresh random 16-byte salt per password.
- **MUST** bound maximum password input byte length (e.g., `<= 1024` bytes) before hashing to prevent memory/CPU exhaustion DoS.
- **MUST** perform dummy verification against a precomputed `$argon2id$` hash when a username is not found if strict user-enumeration timing resistance is required.
- **MUST NOT** log plaintext passwords or raw hashes in application or audit logs.

## Detailed References

- [Argon2 Algorithm & Variants (RFC 9106)](references/01-argon2-algorithm.md)
- [Choosing & Benchmarking Parameters](references/02-choosing-parameters.md)
- [Python `argon2-cffi` API Reference](references/03-api-reference.md)
- [CLI Benchmarking & Installation](references/04-cli-installation.md)
