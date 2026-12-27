import { useEffect, useRef } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Download, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useIsAdmin } from "@/lib/auth";
import { getDesktopIpc } from "@/lib/desktop";

/** Answers of desktop-app/updater.js, through desktop-app/main.js */
type UpdateStatus = {
  phase: "idle" | "downloading" | "ready" | "installing" | "failed";
  percent: number;
  error: string | null;
  current: string;
  latest: string | null;
};
type UpdateCheck = { latest: string; available: boolean; size: number; page: string } | { error: string };

const REASONS: Record<string, string> = {
  OFFLINE: "انقطع الاتصال بالإنترنت أو لا يوجد اتصال. تحقق منه ثم أعد المحاولة.",
  BUSY: "خدمة التحديث لا تستقبل طلبات أخرى الآن. أعد المحاولة بعد ساعة.",
  NO_ACCESS: "تعذر الوصول إلى صفحة الإصدارات على GitHub.",
  NO_INSTALLER: "الإصدار الجديد لم يكتمل رفعه بعد. أعد المحاولة لاحقاً.",
  BAD_RELEASE: "تعذر التحقق من ملف الإصدار الجديد، فلم يُنزَّل.",
  DAMAGED: "الملف الذي وصل تالف، فحُذف ولم يُثبَّت. أعد المحاولة.",
  DISK_FULL: "لا توجد مساحة كافية على القرص. وفّر نحو 1 جيجابايت ثم أعد المحاولة.",
  DISK: "تعذر حفظ ملف التحديث على القرص.",
  CANNOT_START: "لم يسمح ويندوز بتشغيل ملف التحديث. قد يكون برنامج الحماية منعه.",
};
const reason = (code: string) => REASONS[code] ?? `تعذر التحديث (${code}).`;

/** Settings: look for a newer version on GitHub, download it and install it. Owner only. */
export function AppUpdateCard() {
  const isAdmin = useIsAdmin();
  const ipc = getDesktopIpc();
  // Only the page where «تحديث الآن» was pressed may close the app. After going to another screen,
  // for example to sell, a finished download waits for a press on «تثبيت الآن».
  const pressedHere = useRef(false);

  const { data: status, refetch } = useQuery<UpdateStatus>({
    queryKey: ["app-update-status"],
    queryFn: () => ipc!.invoke("update-status"),
    enabled: Boolean(ipc) && isAdmin,
    // The download goes on while another screen is open, so what was seen before is out of date
    staleTime: 0,
    gcTime: 0,
    refetchInterval: (q) => (["downloading", "installing"].includes(q.state.data?.phase ?? "") ? 700 : false),
  });
  const check = useMutation<UpdateCheck>({
    mutationFn: () => ipc!.invoke("update-check"),
    onError: () => {},
  });
  const start = async (channel: "update-download" | "update-install") => {
    await ipc!.invoke(channel).catch(() => {});
    await refetch();
  };

  const phase = status?.phase ?? "idle";
  useEffect(() => {
    if (phase !== "ready" || !pressedHere.current) return;
    pressedHere.current = false;
    void start("update-install");
  }, [phase]);

  if (!isAdmin) return null;

  const answer = check.data;
  const found = answer && !("error" in answer) ? answer : null;
  const latest = found?.latest ?? status?.latest;
  const working = phase === "downloading" || phase === "installing";
  const canUpdate = !working && phase !== "ready" && (Boolean(found?.available) || phase === "failed");
  const error = check.isError ? "DISK" : answer && "error" in answer ? answer.error : phase === "failed" ? status?.error : null;

  return (
    <Card className="shadow-sm border-border/60" data-testid="app-update">
      <CardContent className="py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <RefreshCw className="h-5 w-5 text-primary shrink-0" />
            <div>
              <div className="font-bold text-base">تحديث البرنامج</div>
              <div className="text-sm text-muted-foreground">
                {status ? (
                  <>
                    الإصدار المثبّت: <bdi dir="ltr" className="font-mono font-bold text-foreground">{status.current}</bdi>
                  </>
                ) : ipc ? (
                  "..."
                ) : (
                  "يُحدَّث من برنامج سطح المكتب على كمبيوتر المحل، وليس من المتصفح."
                )}
              </div>
            </div>
          </div>
          {ipc && !working && phase !== "ready" && !canUpdate && (
            <Button type="button" variant="outline" className="gap-2 font-bold" disabled={check.isPending} onClick={() => check.mutate()}>
              {check.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {check.isPending ? "جاري البحث..." : "البحث عن تحديث"}
            </Button>
          )}
          {canUpdate && (
            <Button
              type="button"
              className="gap-2 font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={() => {
                pressedHere.current = true;
                void start("update-download");
              }}
            >
              <Download className="h-4 w-4" />
              {phase === "failed" ? "إعادة المحاولة" : "تحديث الآن"}
            </Button>
          )}
          {phase === "ready" && (
            <Button type="button" className="gap-2 font-bold bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => void start("update-install")}>
              <Download className="h-4 w-4" />
              تثبيت الآن
            </Button>
          )}
        </div>

        {found && !found.available && (
          <div role="status" className="flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
            لديك آخر إصدار. لا يوجد تحديث جديد.
          </div>
        )}

        {canUpdate && phase !== "failed" && found && (
          <div role="status" className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 p-3 text-sm space-y-1.5">
            <div className="font-bold">
              يوجد إصدار جديد: <bdi dir="ltr" className="font-mono">{found.latest}</bdi>{" "}
              <span className="font-normal text-muted-foreground">({Math.round(found.size / 1e6)} ميجابايت)</span>{" "}
              <a href={found.page} target="_blank" rel="noreferrer" className="text-primary underline font-normal">
                ما الجديد؟
              </a>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              بعد التنزيل يُغلق البرنامج ويُفتح الإصدار الجديد وحده. تبقى بياناتك كما هي، وتُحفظ نسخة احتياطية منها أولاً. أنهِ أي فاتورة مفتوحة قبل أن تبدأ.
            </p>
          </div>
        )}

        {phase === "downloading" && (
          <div role="status" className="space-y-2 text-sm">
            <div className="flex justify-between font-bold">
              <span>
                جاري تنزيل الإصدار <bdi dir="ltr" className="font-mono">{latest}</bdi>
              </span>
              <span className="font-mono">{status?.percent ?? 0}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-muted overflow-hidden">
              <div className="h-full bg-emerald-600 transition-all" style={{ width: `${status?.percent ?? 0}%` }} />
            </div>
            <p className="text-muted-foreground leading-relaxed">
              ابقَ في هذه الصفحة وسيكتمل التحديث وحده. يمكنك الرجوع إلى البيع: لن يُغلق البرنامج حتى تعود إلى هنا وتضغط «تثبيت الآن».
            </p>
          </div>
        )}

        {phase === "ready" && (
          <div role="status" className="text-sm font-bold">
            الإصدار <bdi dir="ltr" className="font-mono">{latest}</bdi> جاهز. عند التثبيت يُغلق البرنامج ثم يُفتح وحده.
          </div>
        )}
        {phase === "installing" && (
          <div role="status" className="flex items-center gap-2 text-sm font-bold">
            <Loader2 className="h-4 w-4 animate-spin" />
            يُغلق البرنامج الآن لتثبيت الإصدار الجديد، ثم يُفتح وحده.
          </div>
        )}

        {error && !working && (
          <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm font-bold text-rose-700 dark:text-rose-300">
            {reason(error)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
