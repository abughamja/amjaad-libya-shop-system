import { useState } from "react";
import { useLocation } from "wouter";
import { LockKeyhole, ShieldCheck, AlertTriangle } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useLogin } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { AmjaadBrandMark } from "@/components/amjaad-logo";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";

const loginSchema = z.object({
  username: z.string().min(1, "اسم المستخدم مطلوب"),
  password: z.string().min(1, "كلمة المرور مطلوبة"),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export default function Login() {
  const [, setLocation] = useLocation();
  const { login: setAuthToken } = useAuth();
  const { toast } = useToast();
  const [capsLockOn, setCapsLockOn] = useState(false);

  const loginMutation = useLogin();

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: "",
      password: "",
    },
  });

  const onSubmit = (data: LoginFormValues) => {
    loginMutation.mutate(
      { data },
      {
        onSuccess: (res) => {
          setAuthToken(res.token);
          toast({
            title: "تم تسجيل الدخول بنجاح",
            description: "مرحباً بك في منظومة أمجاد للمبيعات",
          });
          setLocation("/");
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "خطأ في تسجيل الدخول",
            description:
              err?.data?.error || "تأكد من اسم المستخدم وكلمة المرور",
          });
        },
      },
    );
  };

  return (
    <div className="min-h-screen flex bg-background" dir="rtl">
      {/* Architectural Navy Identity Panel (Desktop) */}
      <div className="hidden lg:flex lg:w-[46%] bg-[#0F2942] text-white flex-col justify-between p-12 relative overflow-hidden border-l border-slate-800">
        <svg
          className="absolute inset-0 w-full h-full opacity-[0.06] pointer-events-none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <pattern id="amjaad-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="white" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#amjaad-grid)" />
        </svg>

        <div className="relative z-10 flex items-center gap-3">
          <AmjaadBrandMark className="w-10 h-10" />
          <span className="text-sm font-semibold text-slate-300">نظام إدارة المتاجر ونقاط البيع</span>
        </div>

        <div className="relative z-10 space-y-6 my-auto">
          <AmjaadBrandMark className="w-20 h-20 shadow-lg rounded-2xl" />
          <div className="space-y-2">
            <h1 className="text-4xl font-extrabold tracking-tight text-white">
              منظومة أمجاد للمبيعات
            </h1>
            <p className="text-base text-slate-300 max-w-md leading-relaxed">
              إدارة متكاملة لنقاط البيع، العبوات، الجرد، المشتريات، والخزائن النقدية بدقة واستقلالية تامة.
            </p>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-slate-300">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
          <span>قاعدة بيانات محلية مستقلة — جاهز للعمل دون إنترنت</span>
        </div>
      </div>

      {/* Sign-In Form Surface */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md bg-card border rounded-2xl p-8 shadow-sm space-y-6">
          <div className="text-center space-y-2">
            <div className="lg:hidden mx-auto w-16 h-16 flex items-center justify-center mb-2">
              <AmjaadBrandMark className="w-16 h-16" />
            </div>
            <h2 className="text-2xl font-extrabold text-foreground">تسجيل الدخول</h2>
            <p className="text-sm text-muted-foreground">
              أدخل اسم المستخدم وكلمة المرور للوصول إلى لوحة العمل
            </p>
          </div>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="username"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-sm font-semibold">اسم المستخدم</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="أدخل اسم المستخدم"
                        {...field}
                        dir="ltr"
                        className="text-right h-11"
                        autoFocus
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-sm font-semibold">كلمة المرور</FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        placeholder="••••••••"
                        {...field}
                        dir="ltr"
                        className="text-right h-11"
                        onKeyUp={(e) => setCapsLockOn(e.getModifierState("CapsLock"))}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {capsLockOn && (
                <div className="flex items-center gap-2 text-xs font-semibold bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-400/40 rounded-lg px-3 py-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>تنبيه: مفتاح الأحرف الكبيرة (Caps Lock) مفعّل</span>
                </div>
              )}
              <Button
                type="submit"
                className="w-full h-11 text-sm font-bold cursor-pointer mt-2"
                disabled={loginMutation.isPending}
              >
                {loginMutation.isPending ? "جاري تسجيل الدخول..." : "تسجيل الدخول"}
              </Button>
            </form>
          </Form>

          <div className="lg:hidden flex items-center justify-center gap-2 pt-2 border-t text-xs text-muted-foreground">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            <span>قاعدة بيانات محلية مستقلة — جاهز للعمل دون إنترنت</span>
          </div>
        </div>
      </div>
    </div>
  );
}
