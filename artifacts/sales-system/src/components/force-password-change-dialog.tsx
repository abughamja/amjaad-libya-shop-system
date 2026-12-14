import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";

const MIN_LENGTH = 6;

/**
 * Blocks the app while the signed-in account still uses a default password (admin123).
 * The server refuses every other request (PASSWORD_CHANGE_REQUIRED) until it is changed,
 * so the dialog cannot be dismissed; the only other way out is signing out.
 */
export function ForcePasswordChangeDialog() {
  const { isAuthenticated, token, user, login, logout } = useAuth();
  const [serverFlag, setServerFlag] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Tokens issued before this check existed carry no flag, so ask the server too
  useEffect(() => {
    setServerFlag(false);
    if (!isAuthenticated || !token) return;
    let cancelled = false;
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (!cancelled && me?.mustChangePassword) setServerFlag(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, token]);

  const open = isAuthenticated && (!!user?.mustChangePassword || serverFlag);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (next.length < MIN_LENGTH) {
      setError(`كلمة المرور الجديدة يجب أن تكون ${MIN_LENGTH} أحرف على الأقل`);
      return;
    }
    if (next !== confirm) {
      setError("كلمتا المرور الجديدتان غير متطابقتين");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        setError(data.error || "تعذّر تغيير كلمة المرور");
        return;
      }
      setCurrent("");
      setNext("");
      setConfirm("");
      login(data.token);
      // Pages loaded while blocked got 403s; reload so they fetch again with the new token
      window.location.reload();
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AlertDialog open={open}>
      <AlertDialogContent dir="rtl" className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-right text-lg font-bold">
            غيّر كلمة المرور قبل المتابعة
          </AlertDialogTitle>
          <AlertDialogDescription className="text-right leading-relaxed">
            هذا الحساب يستخدم كلمة المرور الافتراضية المعروفة للجميع. اختر كلمة مرور جديدة
            لحماية بيانات المحل.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="pw-current">كلمة المرور الحالية</Label>
            <Input
              id="pw-current"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw-new">كلمة المرور الجديدة</Label>
            <Input
              id="pw-new"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw-confirm">أعد كتابة كلمة المرور الجديدة</Label>
            <Input
              id="pw-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
          {error && <p className="text-sm font-medium text-destructive">{error}</p>}
          <div className="flex gap-2 pt-1">
            <Button type="submit" className="flex-1" disabled={saving}>
              {saving ? "جارٍ الحفظ..." : "حفظ كلمة المرور"}
            </Button>
            <Button type="button" variant="outline" onClick={logout} disabled={saving}>
              تسجيل الخروج
            </Button>
          </div>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
