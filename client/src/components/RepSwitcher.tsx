import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRep, REP_OPTIONS, RepEmail } from "@/contexts/RepContext";
import { UserCircle } from "lucide-react";

export function RepSwitcher() {
  const { selectedRep, setSelectedRep, repInfo } = useRep();

  const currentOption = REP_OPTIONS.find(r => r.email === selectedRep) || REP_OPTIONS[0];

  return (
    <div className="flex items-center gap-2">
      <UserCircle className="h-5 w-5 text-muted-foreground" />
      <Select
        value={currentOption.value}
        onValueChange={(value) => {
          const option = REP_OPTIONS.find(r => r.value === value);
          if (option) {
            setSelectedRep(option.email);
          }
        }}
      >
        <SelectTrigger className="min-w-[235px] w-auto bg-card border-border" aria-label="Select view"><SelectValue placeholder="Select view" />
        </SelectTrigger>
        <SelectContent className="bg-card border-border shadow-xl">
          {REP_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
