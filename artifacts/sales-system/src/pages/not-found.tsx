import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AlertCircle } from "lucide-react";

export default function NotFound() {
  return (
    <div dir="rtl" className="min-h-screen w-full flex items-center justify-center bg-muted/50">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6 space-y-4">
          <div className="flex gap-2 items-center">
            <AlertCircle className="h-8 w-8 text-red-500" />
            <h1 className="text-2xl font-bold text-foreground">الصفحة غير موجودة</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            الرابط الذي فتحته غير موجود في المنظومة.
          </p>
          <Button onClick={() => (window.location.hash = "#/")}>العودة إلى الشاشة الرئيسية</Button>
        </CardContent>
      </Card>
    </div>
  );
}
