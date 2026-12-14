import React from "react";
import { Button } from "@/components/ui/button";

interface State {
  error: Error | null;
}

/**
 * Catches render errors in any page so the cashier sees a way back instead of a
 * blank white window. Saved data is on the server, so reloading is always safe.
 */
export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("UI crashed:", error, info.componentStack);
  }

  private goHome = () => {
    window.location.hash = "#/";
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div dir="rtl" className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full rounded-xl border bg-card p-6 text-center space-y-4 shadow-sm">
          <h1 className="text-xl font-bold">حدث خطأ غير متوقع في هذه الشاشة</h1>
          <p className="text-muted-foreground leading-relaxed">
            لم تُفقد أي بيانات محفوظة. اضغط «إعادة التحميل» للمتابعة، وإذا تكرر الخطأ أبلغ الدعم الفني.
          </p>
          <p className="text-xs text-muted-foreground break-all" dir="ltr">
            {this.state.error.message}
          </p>
          <div className="flex gap-2 justify-center">
            <Button onClick={() => window.location.reload()}>إعادة التحميل</Button>
            <Button variant="outline" onClick={this.goHome}>
              الشاشة الرئيسية
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
