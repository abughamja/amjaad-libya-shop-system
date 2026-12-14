// Passwords printed in the docs / install notes. An account using one of them must
// pick a new password before it can do anything else.
export const KNOWN_DEFAULT_PASSWORDS = new Set(["admin123"]);

export const MIN_PASSWORD_LENGTH = 6;

export function isKnownDefaultPassword(password: string): boolean {
  return KNOWN_DEFAULT_PASSWORDS.has(password);
}

/** Returns an Arabic error message when the new password is not acceptable, else null. */
export function newPasswordError(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`;
  }
  if (isKnownDefaultPassword(password)) {
    return "لا يمكن استخدام كلمة المرور الافتراضية، اختر كلمة مرور أخرى";
  }
  return null;
}
