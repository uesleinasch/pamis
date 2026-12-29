export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(sealed: Buffer): string
}

export interface Sealed {
  value: string
  encrypted: boolean
}

export function sealSecret(cipher: Cipher | null, secret: string): Sealed {
  if (!secret || !cipher?.isEncryptionAvailable()) return { value: secret, encrypted: false }
  return { value: cipher.encryptString(secret).toString('base64'), encrypted: true }
}

export function openSecret(cipher: Cipher | null, sealed: Sealed): string | null {
  if (!sealed.encrypted) return sealed.value
  if (!cipher?.isEncryptionAvailable()) return null
  try {
    return cipher.decryptString(Buffer.from(sealed.value, 'base64'))
  } catch {
    return null
  }
}
