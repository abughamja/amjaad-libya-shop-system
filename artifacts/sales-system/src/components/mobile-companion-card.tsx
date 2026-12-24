import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import {
  Smartphone,
  Wifi,
  Globe,
  QrCode,
  ShieldCheck,
  RefreshCw,
  Trash2,
  Download,
  Play,
  Square,
  Copy,
  Check,
  Loader2,
  Signpost,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

interface NetworkStatus {
  lanEnabled: boolean;
  lanActive: boolean;
  lanPort: number;
  lanUrls: string[];
  tunnelEnabled: boolean;
  tunnelStatus: string;
  tunnelUrl: string;
  tunnelError: string;
  cloudflaredInstalled: boolean;
  configuredRemoteUrl: string;
  remoteUrl: string;
  hasTunnelToken: boolean;
  signpostUrl: string;
  signpost: { state: "off" | "waiting" | "ok" | "error"; error: string; savedAt: string | null };
}

interface PairedDevice {
  id: number;
  deviceName: string;
  role: string;
  lastSeenAt: string | null;
  lastIp: string;
  revokedAt: string | null;
  createdAt: string;
}

async function apiFetch<T = any>(url: string, opts?: RequestInit): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(url, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "تعذر إتمام الطلب");
  return data as T;
}

export function MobileCompanionCard() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [selectedRole, setSelectedRole] = useState<"admin" | "cashier" | "salesman">("admin");
  const [customRemoteUrl, setCustomRemoteUrl] = useState("");
  const [tunnelTokenInput, setTunnelTokenInput] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrMeta, setQrMeta] = useState<{ code: string; lanUrls: string[]; remoteUrl: string; role: string } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [signpostInput, setSignpostInput] = useState("");

  const { data: netStatus, isLoading: netLoading } = useQuery<NetworkStatus>({
    queryKey: ["mobile-network-status"],
    queryFn: () => apiFetch<NetworkStatus>("/api/mobile/network-status"),
    refetchInterval: 8000,
  });

  const { data: devicesData } = useQuery<{ devices: PairedDevice[] }>({
    queryKey: ["mobile-devices"],
    queryFn: () => apiFetch<{ devices: PairedDevice[] }>("/api/mobile/devices"),
  });

  useEffect(() => {
    if (netStatus?.configuredRemoteUrl !== undefined) {
      setCustomRemoteUrl(netStatus.configuredRemoteUrl || "");
    }
  }, [netStatus?.configuredRemoteUrl]);

  useEffect(() => {
    if (netStatus?.signpostUrl !== undefined) setSignpostInput(netStatus.signpostUrl);
  }, [netStatus?.signpostUrl]);

  const updateNetworkMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<NetworkStatus>("/api/mobile/network-config", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mobile-network-status"] });
      toast({ title: "تم تحديث إعدادات اتصال الهاتف" });
    },
    onError: (err: Error) => {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    },
  });

  const installTunnelMutation = useMutation({
    mutationFn: () => apiFetch("/api/mobile/tunnel/install", { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mobile-network-status"] });
      toast({ title: "تم تثبيت أداة الاتصال عن بُعد بنجاح" });
    },
    onError: (err: Error) => {
      toast({ variant: "destructive", title: "تعذر التثبيت", description: err.message });
    },
  });

  const toggleTunnelMutation = useMutation({
    mutationFn: (start: boolean) =>
      apiFetch(`/api/mobile/tunnel/${start ? "start" : "stop"}`, { method: "POST" }),
    onSuccess: (_, started) => {
      queryClient.invalidateQueries({ queryKey: ["mobile-network-status"] });
      toast({ title: started ? "تم تشغيل الاتصال الخارجي عبر الإنترنت" : "تم إيقاف الاتصال الخارجي" });
    },
    onError: (err: Error) => {
      toast({ variant: "destructive", title: "خطأ في النفق الخارجي", description: err.message });
    },
  });

  const hostingFileMutation = useMutation({
    mutationFn: () => apiFetch<{ fileName: string; content: string }>("/api/mobile/signpost/file", { method: "POST" }),
    onSuccess: ({ fileName, content }) => {
      const url = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({ title: "تم تنزيل ملف الاستضافة", description: "ارفعه باسم index.php إلى مجلد العنوان في الاستضافة" });
    },
    onError: (err: Error) => {
      toast({ variant: "destructive", title: "تعذر تنزيل الملف", description: err.message });
    },
  });

  const testSignpostMutation = useMutation({
    mutationFn: () => apiFetch("/api/mobile/signpost/test", { method: "POST" }),
    onSuccess: () => toast({ title: "العنوان الثابت يعمل", description: "سيجد الهاتف كمبيوتر المحل من هذا العنوان تلقائياً" }),
    onError: (err: Error) => {
      toast({ variant: "destructive", title: "العنوان الثابت لا يعمل بعد", description: err.message });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["mobile-network-status"] }),
  });

  const createQrMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ code: string; lanUrls: string[]; remoteUrl: string; role: string; qrPayload: string }>(
        "/api/mobile/pair/create-qr",
        {
          method: "POST",
          body: JSON.stringify({ role: selectedRole }),
        },
      ),
    onSuccess: async (data) => {
      const pngUrl = await QRCode.toDataURL(data.qrPayload, {
        width: 240,
        margin: 1,
        color: { dark: "#0F2942", light: "#FFFFFF" },
      });
      setQrDataUrl(pngUrl);
      setQrMeta({
        code: data.code,
        lanUrls: data.lanUrls,
        remoteUrl: data.remoteUrl,
        role: data.role,
      });
      toast({ title: "رمز الربط جاهز", description: "امسح الرمز من تطبيق أمجاد على هاتفك الأندرويد" });
    },
    onError: (err: Error) => {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (deviceId: number) =>
      apiFetch(`/api/mobile/devices/${deviceId}/revoke`, { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mobile-devices"] });
      toast({ title: "تم إلغاء صلاحية الهاتف بنجاح" });
    },
    onError: (err: Error) => {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    },
  });

  const activeDevices = (devicesData?.devices || []).filter((d) => !d.revokedAt);

  return (
    <Card className="shadow-xs border-border rounded-2xl overflow-hidden">
      <CardHeader className="pb-3 border-b border-border bg-muted/30">
        <CardTitle className="text-base font-bold flex items-center justify-between flex-wrap gap-2">
          <span className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F2942] text-emerald-400">
              <Smartphone className="h-4 w-4" />
            </span>
            ربط تطبيق الأندرويد (كاشير الجوال والمراقبة الحية)
          </span>
          <div className="flex items-center gap-1.5">
            <Badge
              variant="outline"
              className={
                netStatus?.lanActive
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                  : "bg-muted text-muted-foreground"
              }
            >
              {netStatus?.lanActive ? "Wi-Fi متصل" : "Wi-Fi متوقف"}
            </Badge>
            <Badge
              variant="outline"
              className={
                netStatus?.remoteUrl
                  ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30"
                  : "bg-muted text-muted-foreground"
              }
            >
              {netStatus?.remoteUrl ? "خارج المحل جاهز" : "بدون اتصال خارجي"}
            </Badge>
          </div>
        </CardTitle>
      </CardHeader>

      <CardContent className="pt-5 space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Connection Controls */}
          <div className="lg:col-span-7 space-y-4">
            {/* Local Wi-Fi Section */}
            <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Wifi className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-sm font-bold text-foreground">تشغيل الاتصال على شبكة المحل (Wi-Fi)</div>
                    <div className="text-xs text-muted-foreground">
                      يعمل التطبيق داخل المحل مباشرة حتى عند انقطاع الإنترنت
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={netStatus?.lanEnabled ? "default" : "outline"}
                  className={netStatus?.lanEnabled ? "bg-emerald-600 hover:bg-emerald-700 text-white" : ""}
                  disabled={netLoading || updateNetworkMutation.isPending}
                  onClick={() =>
                    updateNetworkMutation.mutate({ mobile_lan_enabled: !netStatus?.lanEnabled })
                  }
                >
                  {netStatus?.lanEnabled ? "مفعّل (إيقاف)" : "تفعيل Wi-Fi"}
                </Button>
              </div>

              {netStatus?.lanUrls && netStatus.lanUrls.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  <span className="text-muted-foreground">عنوان الشبكة المحلية:</span>
                  {netStatus.lanUrls.map((url) => (
                    <span
                      key={url}
                      dir="ltr"
                      className="px-2 py-0.5 rounded-md bg-background border border-border tabular-nums font-bold"
                    >
                      {url}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Outside Shop Remote Access Section */}
            <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <Globe className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <div>
                    <div className="text-sm font-bold text-foreground">الاتصال من خارج المحل (البيت أو السفر)</div>
                    <div className="text-xs text-muted-foreground">
                      نفق مشفّر آمن (Cloudflare Tunnel) بدون فتح منافذ في الراوتر
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {!netStatus?.cloudflaredInstalled ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      disabled={installTunnelMutation.isPending}
                      onClick={() => installTunnelMutation.mutate()}
                    >
                      {installTunnelMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      تثبيت أداة الاتصال عن بُعد
                    </Button>
                  ) : netStatus?.tunnelStatus === "running" || netStatus?.tunnelEnabled ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      className="gap-1.5"
                      disabled={toggleTunnelMutation.isPending}
                      onClick={() => toggleTunnelMutation.mutate(false)}
                    >
                      <Square className="h-3.5 w-3.5" />
                      إيقاف الاتصال الخارجي
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      className="gap-1.5 bg-[#0F2942] hover:bg-[#0F2942]/90 text-white"
                      disabled={toggleTunnelMutation.isPending}
                      onClick={() => toggleTunnelMutation.mutate(true)}
                    >
                      {toggleTunnelMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      تشغيل الاتصال الخارجي
                    </Button>
                  )}
                </div>
              </div>

              {netStatus?.tunnelUrl && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs">
                  <span className="font-bold text-emerald-700 dark:text-emerald-300">الرابط الخارجي النشط:</span>
                  <span dir="ltr" className="font-bold tabular-nums truncate text-foreground">
                    {netStatus.tunnelUrl}
                  </span>
                </div>
              )}

              {netStatus?.tunnelError && (
                <div className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                  {netStatus.tunnelError}
                </div>
              )}

              <div className="space-y-2 pt-1 border-t border-border/60">
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs text-muted-foreground">رابط نفق ثابت خاص بك (اتركه فارغاً إن لم يكن لديك نفق Cloudflare مسجل أو Tailscale):</Label>
                    <Input
                      dir="ltr"
                      placeholder="http://100.x.x.x:38492"
                      value={customRemoteUrl}
                      onChange={(e) => setCustomRemoteUrl(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={updateNetworkMutation.isPending}
                    onClick={() => updateNetworkMutation.mutate({ mobile_remote_url: customRemoteUrl })}
                  >
                    حفظ الرابط
                  </Button>
                </div>

                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      رمز Cloudflare Tunnel Token الثابت {netStatus?.hasTunnelToken ? "(محفوظ ✓)" : "(اختياري لعدم تغير الرابط بعد انقطاع الكهرباء)"}:
                    </Label>
                    <Input
                      dir="ltr"
                      type="password"
                      placeholder={netStatus?.hasTunnelToken ? "•••••••••••• (محفوظ — أدخل للتغيير)" : "eyJhIjoi..."}
                      value={tunnelTokenInput}
                      onChange={(e) => setTunnelTokenInput(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={updateNetworkMutation.isPending || !tunnelTokenInput.trim()}
                    onClick={() => {
                      updateNetworkMutation.mutate({ mobile_tunnel_token: tunnelTokenInput.trim() });
                      setTunnelTokenInput("");
                    }}
                  >
                    حفظ التوكن
                  </Button>
                </div>
              </div>
            </div>

            {/* Fixed address on the shop's own hosting */}
            <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <Signpost className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <div>
                  <div className="text-sm font-bold text-foreground">عنوان ثابت على استضافة الشركة</div>
                  <div className="text-xs text-muted-foreground">
                    يجد الهاتف كمبيوتر المحل من هذا العنوان بعد كل تشغيل، دون مسح رمز QR من جديد
                  </div>
                </div>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <Label htmlFor="signpost-url" className="text-xs text-muted-foreground">العنوان:</Label>
                  <Input
                    id="signpost-url"
                    dir="ltr"
                    placeholder="https://pos.yourshop.ly"
                    value={signpostInput}
                    onChange={(e) => setSignpostInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      // This card sits inside the company form: Enter must save the address, not that form
                      e.preventDefault();
                      updateNetworkMutation.mutate({ mobile_signpost_url: signpostInput });
                    }}
                    className="h-8 text-xs"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  disabled={updateNetworkMutation.isPending || signpostInput.trim() === (netStatus?.signpostUrl ?? "")}
                  onClick={() => updateNetworkMutation.mutate({ mobile_signpost_url: signpostInput })}
                >
                  حفظ العنوان
                </Button>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  disabled={hostingFileMutation.isPending}
                  onClick={() => hostingFileMutation.mutate()}
                >
                  {hostingFileMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  تنزيل ملف الاستضافة
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  disabled={testSignpostMutation.isPending || !netStatus?.signpostUrl}
                  onClick={() => testSignpostMutation.mutate()}
                >
                  {testSignpostMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  اختبار العنوان
                </Button>
              </div>

              {netStatus?.signpostUrl && (
                <p
                  role="status"
                  className={`text-xs font-medium ${
                    netStatus.signpost.state === "ok"
                      ? "text-emerald-700 dark:text-emerald-300"
                      : netStatus.signpost.state === "error"
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-muted-foreground"
                  }`}
                >
                  {netStatus.signpost.state === "ok" && netStatus.signpost.savedAt
                    ? `يعمل. آخر تحديث للعنوان: ${new Date(netStatus.signpost.savedAt).toLocaleString("ar-LY")}`
                    : netStatus.signpost.state === "error"
                      ? `${netStatus.signpost.error} تعاد المحاولة تلقائياً.`
                      : "ينتظر تشغيل الاتصال الخارجي أعلاه."}
                </p>
              )}
            </div>

            {/* Paired Devices List */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  الهواتف المرتبطة ({activeDevices.length})
                </span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={() => queryClient.invalidateQueries({ queryKey: ["mobile-devices"] })}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>

              {activeDevices.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2">
                  لا توجد هواتف مرتبطة حالياً. أنشئ رمز QR وامسحه من التطبيق.
                </p>
              ) : (
                <div className="space-y-2">
                  {activeDevices.map((dev) => (
                    <div
                      key={dev.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold text-foreground flex items-center gap-2">
                          <span>{dev.deviceName}</span>
                          <Badge variant="secondary" className="text-xs">
                            {dev.role === "admin" ? "مدير كامل" : dev.role === "cashier" ? "كاشير" : "بائع فقط"}
                          </Badge>
                        </div>
                        <div className="text-muted-foreground tabular-nums">
                          آخر ظهور: {dev.lastSeenAt ? new Date(dev.lastSeenAt).toLocaleString("ar-LY") : "جديد"}
                          {dev.lastIp ? ` • ${dev.lastIp}` : ""}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-rose-600 hover:text-rose-700 hover:bg-rose-500/10 gap-1"
                        onClick={() => revokeMutation.mutate(dev.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        إلغاء الوصول
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: QR Pairing Generator */}
          <div className="lg:col-span-5 rounded-2xl border border-border bg-muted/15 p-4 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="text-sm font-bold flex items-center gap-2">
                <QrCode className="h-4 w-4 text-primary" />
                إنشاء رمز QR لربط هاتف جديد
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">اختر صلاحية الهاتف:</Label>
                <div className="grid grid-cols-3 gap-1.5 bg-muted p-1 rounded-xl">
                  {(
                    [
                      { id: "admin", label: "مدير كامل" },
                      { id: "cashier", label: "كاشير" },
                      { id: "salesman", label: "بائع فقط" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedRole(item.id)}
                      className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        selectedRole === item.id
                          ? "bg-card text-foreground shadow-xs border border-border"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <Button
                type="button"
                className="w-full gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                disabled={createQrMutation.isPending}
                onClick={() => createQrMutation.mutate()}
              >
                {createQrMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <QrCode className="h-4 w-4" />
                )}
                توليد رمز QR الآن
              </Button>
            </div>

            {qrDataUrl ? (
              <div className="bg-white text-slate-900 rounded-2xl border border-slate-200 p-4 text-center space-y-2.5 shadow-xs">
                <img
                  src={qrDataUrl}
                  alt="QR Pairing Code"
                  className="w-48 h-48 mx-auto rounded-lg"
                />
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-600">
                    صالح لمدة 5 دقائق • الصلاحية:{" "}
                    {qrMeta?.role === "admin" ? "مدير كامل" : qrMeta?.role === "cashier" ? "كاشير" : "بائع فقط"}
                  </div>
                  {qrMeta?.code && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(qrMeta.code);
                        setCopiedCode(true);
                        setTimeout(() => setCopiedCode(false), 1800);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-extrabold tabular-nums text-slate-800 cursor-pointer"
                    >
                      {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      رمز يدوي: {qrMeta.code}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground space-y-1.5">
                <QrCode className="h-10 w-10 mx-auto opacity-30" />
                <p>اضغط &quot;توليد رمز QR الآن&quot; لعرض رمز المسح وربط هاتفك خلال ثوانٍ.</p>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
