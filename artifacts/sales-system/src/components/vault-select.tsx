import { useQuery } from "@tanstack/react-query";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface VaultRow { id: number; name: string; currency: string; is_default: number }

async function loadVaults(): Promise<VaultRow[]> {
  const res = await fetch("/api/finance/vaults", { headers: { Authorization: `Bearer ${localStorage.getItem("token") ?? ""}` } });
  if (!res.ok) throw new Error("vaults");
  return res.json();
}

/**
 * The vault money goes into or comes out of. With nothing chosen it shows, and the server uses, the main safe,
 * or the dollar vault for dollars. `value` 0 means nothing chosen yet.
 */
export function VaultSelect({ label, currency, value, onChange }: { label: string; currency: string; value: number; onChange: (id: number) => void }) {
  const { data: vaults = [] } = useQuery({ queryKey: ["finance-vaults"], queryFn: loadVaults });
  const preset = (currency === "USD" ? vaults.find((v) => v.currency === "USD") : undefined) ?? vaults.find((v) => v.is_default === 1) ?? vaults[0];
  const shown = vaults.some((v) => v.id === value) ? value : preset?.id;
  if (!shown) return null;
  return (
    <div className="space-y-2">
      <Label className="text-xs font-bold">{label}</Label>
      <Select value={String(shown)} onValueChange={(v) => v && onChange(Number(v))}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {vaults.map((v) => (
            <SelectItem key={v.id} value={String(v.id)}>{v.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
