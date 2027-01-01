import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Ruler, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useUnits, type Unit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { apiFetch } from "@/lib/warehouses";

interface UnitsEditorProps {
  /** The unit chosen in the form behind, if there is one */
  selected?: string;
  /** That choice has to change: a unit was added, or the chosen one was renamed or deleted */
  onSelect?: (name: string) => void;
}

type Change = { method: "POST" | "PUT" | "DELETE"; id?: number; body?: { name?: string; allowsFractions?: boolean } };

const intoView = (row: HTMLLIElement | null) => row?.scrollIntoView({ block: "nearest" });

/** The shop's list of units: add, rename, choose which are sold in parts, delete */
export function UnitsEditor({ selected, onSelect }: UnitsEditorProps) {
  const { units, ready } = useUnits();
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [addedId, setAddedId] = useState<number | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const change = useMutation({
    mutationFn: ({ method, id, body }: Change) =>
      apiFetch<Unit>(id ? `/api/units/${id}` : "/api/units", { method, body: body && JSON.stringify(body) }),
    // A renamed unit also shows on products, requests and the sell screen
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (err: { message?: string }) =>
      toast({ variant: "destructive", title: "لم يتم الحفظ", description: err.message || "تعذر الاتصال بالنظام" }),
  });

  const add = () => {
    const name = newName.trim();
    if (!name || change.isPending) return;
    change.mutate({ method: "POST", body: { name } }, {
      onSuccess: (unit) => {
        setNewName("");
        setAddedId(unit.id);
        onSelect?.(unit.name);
        toast({ title: `تمت إضافة «${unit.name}»` });
      },
    });
  };

  const rename = (unit: Unit) => {
    const name = editing?.name.trim();
    if (!name || change.isPending) return;
    if (name === unit.name) { setEditing(null); return; }
    change.mutate({ method: "PUT", id: unit.id, body: { name } }, {
      onSuccess: (saved) => {
        setEditing(null);
        if (selected === unit.name) onSelect?.(saved.name);
        toast({ title: `صار اسم «${unit.name}»: ${saved.name}` });
      },
    });
  };

  const askDelete = (unit: Unit) => {
    if (unit.productCount > 0) {
      toast({
        variant: "destructive",
        title: `«${unit.name}» مستخدمة (المنتجات: ${unit.productCount})`,
        description: "غيّر وحدة هذه المنتجات أولاً، أو غيّر اسم الوحدة بالقلم.",
      });
      return;
    }
    setEditing(null);
    setConfirmId(unit.id);
  };

  const remove = (unit: Unit) =>
    change.mutate({ method: "DELETE", id: unit.id }, {
      onSuccess: () => {
        setConfirmId(null);
        const first = units.find((u) => u.id !== unit.id);
        if (selected === unit.name && first) onSelect?.(first.name);
        toast({ title: `تم حذف «${unit.name}»` });
      },
    });

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input
          aria-label="اسم الوحدة الجديدة"
          placeholder="اسم الوحدة الجديدة، مثل: طقم"
          maxLength={30}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
        />
        <Button type="button" onClick={add} disabled={change.isPending || !newName.trim()} className="gap-1 shrink-0">
          <Plus className="h-4 w-4" />
          إضافة
        </Button>
      </div>

      <div className="border rounded-lg overflow-hidden">
        <div className="flex items-center gap-3 bg-muted/50 px-3 py-2 text-xs font-bold text-muted-foreground">
          <span className="flex-1">الوحدة</span>
          <span className="w-28 text-center">تباع بالكسور (1.5)</span>
          <span className="w-16" />
        </div>
        {!ready ? (
          <p className="py-6 text-center text-sm text-muted-foreground">جاري التحميل...</p>
        ) : (
          <ul className="divide-y max-h-[22.5rem] overflow-y-auto">
            {units.map((unit) => (
              <li
                key={unit.id}
                ref={unit.id === addedId ? intoView : undefined}
                className={cn("flex min-h-11 items-center gap-3 px-3 py-1", unit.id === addedId && "bg-emerald-500/10")}
              >
                {editing?.id === unit.id ? (
                  <>
                    <Input
                      autoFocus
                      aria-label={`الاسم الجديد بدل ${unit.name}`}
                      maxLength={30}
                      className="h-8 flex-1"
                      value={editing.name}
                      onChange={(e) => setEditing({ id: unit.id, name: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); rename(unit); } }}
                    />
                    <Button type="button" size="sm" className="h-8" disabled={change.isPending || !editing.name.trim()} onClick={() => rename(unit)}>
                      حفظ الاسم
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setEditing(null)}>
                      إلغاء
                    </Button>
                  </>
                ) : confirmId === unit.id ? (
                  <>
                    <span className="flex-1 truncate text-sm">حذف «{unit.name}»؟</span>
                    <Button type="button" size="sm" variant="destructive" className="h-8" disabled={change.isPending} onClick={() => remove(unit)}>
                      نعم، احذف
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setConfirmId(null)}>
                      إلغاء
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="flex-1 min-w-0 truncate text-sm font-medium">
                      {unit.name}
                      {unit.productCount > 0 && (
                        <span className="mr-2 text-xs font-normal text-muted-foreground">المنتجات: {unit.productCount}</span>
                      )}
                    </span>
                    <span className="flex w-28 justify-center">
                      <Switch
                        dir="ltr"
                        aria-label={`بيع «${unit.name}» بالكسور`}
                        checked={unit.allowsFractions}
                        disabled={change.isPending}
                        onCheckedChange={(allowsFractions) => change.mutate({ method: "PUT", id: unit.id, body: { allowsFractions } })}
                      />
                    </span>
                    <span className="flex w-16 justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label={`تغيير اسم ${unit.name}`}
                        onClick={() => { setConfirmId(null); setEditing({ id: unit.id, name: unit.name }); }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive hover:bg-destructive/10"
                        aria-label={`حذف ${unit.name}`}
                        onClick={() => askDelete(unit)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function UnitsDialog({ open, onOpenChange, ...editor }: UnitsEditorProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" dir="rtl">
        <DialogHeader className="text-right pr-8">
          <DialogTitle className="flex items-center gap-2">
            <Ruler className="h-5 w-5 text-primary" />
            وحدات القياس
          </DialogTitle>
        </DialogHeader>
        <UnitsEditor {...editor} />
        <Button type="button" onClick={() => onOpenChange(false)}>تم</Button>
      </DialogContent>
    </Dialog>
  );
}
