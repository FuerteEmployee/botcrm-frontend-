import { GraduationCap } from "lucide-react";
import { cn } from "@/lib/utils";
import { internshipInfo, INTERN_TONE } from "@/lib/internship";
import { isMasked } from "@/lib/format";

/** "Intern till 15 Mar 2027", "Internship ends in 3 days", "Internship ended 2 days ago"; nothing for an employee. */
export function InternBadge({
  employee,
  className,
}: {
  employee: { isIntern?: boolean; internshipEndDate?: string | null; salary?: number | string };
  className?: string;
}) {
  const info = internshipInfo(employee);
  if (!info) return null;
  // A sub-admin kept from pay amounts gets "******" for salary: say nothing about pay then.
  const unpaid = !isMasked(employee.salary) && !(Number(employee.salary) > 0);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap",
        INTERN_TONE[info.tone],
        className,
      )}
      title={info.sentence}
    >
      <GraduationCap className="h-3 w-3" aria-hidden />
      {info.badge}
      {unpaid ? " · unpaid" : ""}
    </span>
  );
}
