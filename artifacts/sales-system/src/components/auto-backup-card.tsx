import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HardDriveDownload, Loader2, Save, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

async function apiFetch<T = unknown>(path: string, options?: RequestInit): Promise<T> {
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

interface BackupStatus {
  dir: string;
  defaultDir: string;
  keepDays: number;
  lastError: string | null;
  files: { name: string; path: string; sizeBytes: number; createdAt: string }[];
}

const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);

/** Automatic daily database snapshots: folder, retention and the list of copies. */
export function AutoBackupCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery<BackupStatus>({
    queryKey: ["auto-backup"],
    queryFn: () => apiFetch("/api/backup/auto"),
  });
  const [dir, setDir] = useState("");
  const [keepDays, setKeepDays] = useState(30);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setDir(data.dir === data.defaultDir ? "" : data.dir);
      setKeepDays(data.keepDays);
    }
  }, [data]);

  const saveConfig = async () => {
    setSaving(true);
    try {
      await apiFetch("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ backup_dir: dir.trim(), backup_keep_days: keepDays }),
      });
      toast({ title: "تم حفظ إعدادات النسخ التلقائي" });
      queryClient.invalidateQueries({ queryKey: ["auto-backup"] });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err?.data?.error });
    } finally {
      setSaving(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const file: any = await apiFetch("/api/backup/auto/run", { method: "POST" });
      toast({ title: "تم إنشاء نسخة احتياطية", description: file.path });
      queryClient.invalidateQueries({ queryKey: ["auto-backup"] });
    } catch (err: any) {
      toast({ variant: "destructive", title: "فشل النسخ الاحتياطي", description: err?.data?.error });
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card className="border-emerald-200 dark:border-emerald-900">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2 text-emerald-800 dark:text-emerald-400">
          <HardDriveDownload className="h-4 w-4" />
          النسخ الاحتياطي التلقائي اليومي
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground leading-relaxed">
          يأخذ النظام نسخة كاملة من قاعدة البيانات مرة يومياً تلقائياً أثناء العمل. يُنصح باختيار مجلد على فلاشة أو قرص خارجي
          أو مجلد متزامن مع السحابة (مثل OneDrive) لحماية البيانات من تعطل الجهاز.
        </p>
        {data?.lastError && (
          <div className="flex items-start gap-2 text-red-700 bg-red-500/10 rounded-lg p-2 text-xs">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            آخر محاولة فشلت: {data.lastError}
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2 space-y-1">
            <Label>مجلد النسخ (اتركه فارغاً للمجلد الافتراضي)</Label>
            <Input dir="ltr" placeholder={data?.defaultDir ?? ""} value={dir} onChange={(e) => setDir(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>الاحتفاظ بالنسخ (يوم)</Label>
            <Input type="number" min={1} value={keepDays} onChange={(e) => setKeepDays(Math.max(1, Number(e.target.value) || 30))} />
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button type="button" variant="outline" className="gap-2" onClick={() => void saveConfig()} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            حفظ الإعدادات
          </Button>
          <Button type="button" className="gap-2 bg-emerald-600 hover:bg-emerald-700" onClick={() => void runNow()} disabled={running}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardDriveDownload className="h-4 w-4" />}
            نسخة الآن
          </Button>
        </div>
        <div>
          <div className="font-medium mb-1">النسخ الموجودة {data ? `(${data.files.length})` : ""}</div>
          {isLoading ? (
            <div className="text-muted-foreground">جاري التحميل...</div>
          ) : !data?.files.length ? (
            <div className="text-muted-foreground">لا توجد نسخ بعد — ستُنشأ أول نسخة تلقائياً خلال دقيقة من تشغيل النظام.</div>
          ) : (
            <div className="max-h-48 overflow-auto border rounded-lg divide-y" dir="ltr">
              {data.files.map((f) => (
                <div key={f.path} className="flex justify-between gap-2 px-3 py-1.5 text-xs font-mono">
                  <span className="truncate">{f.name}</span>
                  <span className="text-muted-foreground shrink-0">{size(f.sizeBytes)}</span>
                </div>
              ))}
            </div>
          )}
          {data && <div className="text-[11px] text-muted-foreground mt-1" dir="ltr">{data.dir}</div>}
        </div>
      </CardContent>
    </Card>
  );
}
