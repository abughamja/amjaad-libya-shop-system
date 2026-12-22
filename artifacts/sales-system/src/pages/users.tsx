import { useState } from "react";
import {
  useListUsers,
  useCreateUser,
  useDeleteUser,
  getListUsersQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Edit, Plus, Trash2, Users as UsersIcon } from "lucide-react";
import { AccessEditor, type Access } from "@/components/access-editor";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { useIsAdmin } from "@/lib/auth";
import { JOBS, SECTIONS, SWITCHES, matchJob, sectionLevel, switchOn } from "@/lib/permissions";

async function apiFetch<T = unknown>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw { data, status: res.status };
  return data as T;
}

interface Account extends Access {
  id: number;
  username: string;
}

const MIN_PASSWORD_LENGTH = 6;

/** What the account opens, and below it the sensitive things it may do. */
function AccessSummary({ account }: { account: Account }) {
  if (account.role === "admin") return <span className="text-sm text-muted-foreground">كل الأقسام</span>;
  const sections = SECTIONS.map((s) => ({ s, level: sectionLevel(s, account.permissions) })).filter((x) => x.level !== "none");
  const switches = SWITCHES.filter((s) => switchOn(s.id, account.permissions));
  if (sections.length === 0 && switches.length === 0) {
    return <span className="text-sm text-muted-foreground">لا توجد صلاحيات</span>;
  }
  return (
    <div className="space-y-1 min-w-60 max-w-xl whitespace-normal">
      <div className="text-sm leading-6">
        {sections
          .map(({ s, level }) =>
            level === "view" ? `${s.label} (${s.view?.label ?? "عرض فقط"})` : level === "partial" ? `${s.label} (جزئي)` : s.label,
          )
          .join("، ")}
      </div>
      {switches.length > 0 && (
        <div className="text-xs leading-5 text-amber-700 dark:text-amber-400">
          {switches
            .map((s) =>
              s.id === "discount" && account.maxDiscountPct > 0 ? `${s.label} حتى ${account.maxDiscountPct}%` : s.label,
            )
            .join("، ")}
        </div>
      )}
    </div>
  );
}

/** Add or edit one account. Mounted per account, so its fields always start from the saved values. */
function UserDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const createMutation = useCreateUser();
  const isAdmin = useIsAdmin();
  const [username, setUsername] = useState(account?.username ?? "");
  const [password, setPassword] = useState("");
  const [access, setAccess] = useState<Access>({
    role: account?.role ?? JOBS[0].role,
    permissions: account?.permissions ?? JOBS[0].permissions,
    maxDiscountPct: account?.maxDiscountPct ?? 0,
  });
  const [errors, setErrors] = useState<{ username?: string; password?: string; access?: string }>({});
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    if (username.trim().length < 3) found.username = "اسم الدخول 3 أحرف على الأقل";
    if ((!account || password) && password.length < MIN_PASSWORD_LENGTH) {
      found.password = `كلمة المرور ${MIN_PASSWORD_LENGTH} أحرف على الأقل`;
    }
    if (!(access.maxDiscountPct >= 0 && access.maxDiscountPct <= 100)) found.access = "أقصى خصم يجب أن يكون بين 0 و 100";
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    try {
      const data = { username: username.trim(), ...access };
      if (account) {
        await apiFetch(`/api/users/${account.id}`, {
          method: "PUT",
          body: JSON.stringify({ ...data, password: password || undefined }),
        });
      } else {
        await createMutation.mutateAsync({ data: { ...data, password } as any });
      }
      toast({ title: account ? "تم حفظ التعديلات" : "تمت إضافة الموظف" });
      void queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
      onClose();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "تعذر الحفظ",
        description: err?.data?.error || err?.error || "تحقق من البيانات وحاول مرة أخرى",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto" dir="rtl">
        <DialogHeader className="pr-8">
          <DialogTitle className="text-right">{account ? `تعديل حساب ${account.username}` : "إضافة موظف جديد"}</DialogTitle>
          <DialogDescription className="text-right">اختر الوظيفة، ثم خصص الصلاحيات إن احتجت.</DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-5" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="user-name">اسم الدخول</Label>
              <Input
                id="user-name"
                dir="ltr"
                className="text-right"
                placeholder="ahmed"
                autoComplete="off"
                value={username}
                aria-invalid={!!errors.username}
                onChange={(e) => setUsername(e.target.value)}
              />
              {errors.username && <p className="text-xs text-destructive">{errors.username}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="user-password">{account ? "كلمة مرور جديدة (اتركها فارغة للإبقاء)" : "كلمة المرور"}</Label>
              <Input
                id="user-password"
                type="password"
                dir="ltr"
                className="text-right"
                autoComplete="new-password"
                value={password}
                aria-invalid={!!errors.password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {errors.password && <p className="text-xs text-destructive">{errors.password}</p>}
            </div>
          </div>

          <AccessEditor value={access} onChange={setAccess} canGrantManager={isAdmin} />
          {errors.access && <p className="text-xs text-destructive">{errors.access}</p>}

          <div className="flex justify-end gap-2 pt-3 border-t">
            <Button type="button" variant="outline" onClick={onClose}>
              إلغاء
            </Button>
            <Button type="submit" disabled={saving} className="font-bold">
              {account ? "حفظ التعديلات" : "إضافة الموظف"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function UsersPage() {
  // null = closed, "new" = adding, otherwise the account being edited
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  const [deleteUserId, setDeleteUserId] = useState<number | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data, isLoading } = useListUsers({
    query: { queryKey: getListUsersQueryKey() },
  });
  const deleteMutation = useDeleteUser();
  const accounts: Account[] = (data ?? []).map((u: any) => ({
    id: u.id,
    username: u.username,
    role: u.role,
    permissions: Array.isArray(u.permissions) ? u.permissions : [],
    maxDiscountPct: Number(u.maxDiscountPct ?? 0),
  }));

  const confirmDeleteUser = () => {
    if (!deleteUserId) return;
    deleteMutation.mutate(
      { id: deleteUserId },
      {
        onSuccess: () => {
          toast({ title: "تم حذف المستخدم بنجاح" });
          queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
          setDeleteUserId(null);
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "تعذر الحذف",
            description: err?.data?.error || "حدث خطأ أثناء الحذف",
          });
          setDeleteUserId(null);
        },
      },
    );
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-2 border-b">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <UsersIcon className="h-6 w-6 text-primary" />
            <span>الموظفون والصلاحيات</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-1">لكل موظف وظيفة تحدد ما يراه وما يستطيع فعله</p>
        </div>

        <Button className="gap-2 font-bold shadow-sm" onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" />
          إضافة موظف جديد
        </Button>
      </div>

      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="text-right">الموظف</TableHead>
              <TableHead className="text-right">الوظيفة</TableHead>
              <TableHead className="text-right">ماذا يستطيع</TableHead>
              <TableHead className="text-left w-28">الإجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading || accounts.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center py-10 text-muted-foreground">
                  {isLoading ? "جاري تحميل قائمة الموظفين..." : "لا يوجد موظفون بعد"}
                </TableCell>
              </TableRow>
            ) : (
              accounts.map((account) => (
                <TableRow key={account.id}>
                  <TableCell className="font-bold">{account.username}</TableCell>
                  <TableCell>
                    <Badge variant={account.role === "admin" ? "default" : "secondary"} className="font-bold">
                      {matchJob(account.role, account.permissions)?.name ?? "مخصص"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <AccessSummary account={account} />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1 justify-end">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        onClick={() => setEditing(account)}
                        title="تعديل الموظف وصلاحياته"
                        aria-label={`تعديل ${account.username}`}
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                        onClick={() => setDeleteUserId(account.id)}
                        title="حذف المستخدم"
                        aria-label={`حذف ${account.username}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {editing && (
        <UserDialog account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}

      <ConfirmDialog
        open={deleteUserId !== null}
        onOpenChange={(open) => !open && setDeleteUserId(null)}
        title="تأكيد حذف المستخدم"
        description="هل أنت متأكد من حذف هذا المستخدم؟ لا يمكن التراجع عن هذه العملية."
        confirmText="حذف المستخدم"
        variant="destructive"
        onConfirm={confirmDeleteUser}
      />
    </div>
  );
}
