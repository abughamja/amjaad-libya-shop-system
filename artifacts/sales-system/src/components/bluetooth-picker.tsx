import { useEffect, useState } from "react";
import { Bluetooth, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SEARCH_EVENT } from "@/lib/bluetooth-printer";
import { getDesktopIpc } from "@/lib/desktop";

interface Nearby {
  id: string;
  name: string;
}

/**
 * Shown when a label goes to a Bluetooth printer that Windows does not know and no device nearby has the name
 * of a printer: the user chooses it. The desktop app keeps the list (createPrinterChooser in label-link.js);
 * a browser shows a window of its own.
 */
export function BluetoothPicker() {
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<Nearby[]>([]);

  useEffect(() => {
    const onSearch = (e: Event) => setSearching(Boolean((e as CustomEvent).detail) && Boolean(getDesktopIpc()));
    window.addEventListener(SEARCH_EVENT, onSearch);
    return () => window.removeEventListener(SEARCH_EVENT, onSearch);
  }, []);

  useEffect(() => {
    if (!searching) return;
    setDevices([]);
    // A printer is usually recognised by itself before this
    const show = setTimeout(() => setOpen(true), 3000);
    const look = setInterval(async () => setDevices((await getDesktopIpc()?.invoke("bluetooth-nearby").catch(() => null)) ?? []), 700);
    return () => {
      clearTimeout(show);
      clearInterval(look);
      setOpen(false);
    };
  }, [searching]);

  const choose = (id: string) => {
    setOpen(false);
    getDesktopIpc()?.invoke("bluetooth-choose", { id }).catch(() => {});
  };
  const named = devices.filter((d) => d.name);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && choose("")}>
      <DialogContent dir="rtl" className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="pr-6 text-right">اختر طابعة الملصقات</DialogTitle>
          <DialogDescription className="text-right">
            شغّل الطابعة وقرّبها من الكمبيوتر، وتأكد أنها غير متصلة بهاتف. هذه الأجهزة القريبة:
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-64 space-y-1.5 overflow-y-auto">
          {named.map((d) => (
            <Button key={d.id} type="button" variant="outline" className="w-full justify-start gap-2" onClick={() => choose(d.id)}>
              <Bluetooth className="h-4 w-4 shrink-0" />
              <span className="truncate" dir="auto">{d.name}</span>
            </Button>
          ))}
        </div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          جاري البحث...
        </p>
        <Button type="button" variant="secondary" onClick={() => choose("")}>
          إلغاء
        </Button>
      </DialogContent>
    </Dialog>
  );
}
