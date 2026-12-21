import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, useEffect } from "react";
import { z } from "zod";
import { Plus, Search, Pencil, Trash2, Eye, Filter, LayoutGrid, List, MoreVertical, MoreHorizontal, Phone, Mail, MapPin, Building2, UserCircle2, Calendar, Check, Clock, UserX, FileSpreadsheet, GraduationCap } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { PageHeader } from "@/components/shared/page-header";
import { ActionButton } from "@/components/shared/action-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { DataTable, DataTableCell, DataTableRow } from "@/components/shared/data-table";
import { ViewToggle } from "@/components/shared/view-toggle";
import { GridCard } from "@/components/shared/grid-card";
import { FormInput } from "@/components/shared/form-input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DeleteDialog } from "@/components/shared/delete-dialog";
import { Pagination } from "@/components/shared/pagination";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Employee, useEmployeeService, useEmployeeSeatUsage, type Employee as BackendEmployee } from "@/services/employee-service";
import { useDepartmentService } from "@/services/department-service";
import { useBranchService } from "@/services/branch-service";
import { useShiftService } from "@/services/shift-service";
import { useClientDevices, latestDeviceByEmployee } from "@/services/client-service";
import { cn, toISTDateKey } from "@/lib/utils";
import { SkeletonLoader } from "@/components/shared/skeleton-loader";
import { OrgLoadError } from "@/components/branches/org-load-error";
import { useLayoutSettings } from "@/hooks/use-layout-settings";
import { usePermission } from "@/hooks/use-permission";
import { EmployeeImportDialog } from "@/components/employees/employee-import-dialog";
import { InternBadge } from "@/components/employees/intern-badge";

const employeesSearchSchema = z.object({
  departmentId: z.string().optional(),
  // Branches page "N staff" link, and its "move them first" delete refusal.
  branchId: z.string().optional(),
  // Dashboard "Internships ending" link: ?kind=interns.
  kind: z.enum(["all", "interns", "staff"]).optional(),
});

export const Route = createFileRoute("/_app/employees/")({
  validateSearch: (search) => employeesSearchSchema.parse(search),
  component: EmployeesPage,
});

const PAGE_SIZE = 10;

function EmployeesPage() {
  const navigate = useNavigate();
  const { departmentId, branchId, kind } = Route.useSearch();
  const [hasMounted, setHasMounted] = useState(false);
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState<string>(departmentId || "all");
  const [branchFilter, setBranchFilter] = useState<string>(branchId || "all");
  const [shiftFilter, setShiftFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("active");
  const [kindFilter, setKindFilter] = useState<string>(kind || "all");
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (kind) { setKindFilter(kind); setPage(1); }
  }, [kind]);

  // Follow the link when it changes while the page is open (the Branches and
  // Departments pages link here with ?branchId= / ?departmentId=).
  useEffect(() => {
    if (departmentId) {
      setDeptFilter(departmentId);
      setPage(1);
    }
  }, [departmentId]);
  useEffect(() => {
    if (branchId) {
      setBranchFilter(branchId);
      setPage(1);
    }
  }, [branchId]);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<{ id: string; name: string } | null>(null);
  const [deactivateReason, setDeactivateReason] = useState("");
  const [isDeactivating, setIsDeactivating] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const { defaultLayout, updateDefaultLayout } = useLayoutSettings();
  const [view, setView] = useState<"grid" | "list">(defaultLayout);
  const { can } = usePermission();
  const canCreate = can("employees", "create");
  // At the plan's seat cap, Add is disabled with the reason on screen instead
  // of refusing the form after it has been filled in.
  const seats = useEmployeeSeatUsage();
  const atSeatLimit = seats?.limit != null && seats.used >= seats.limit;
  const canEdit = can("employees", "edit");
  const canDelete = can("employees", "delete");

  useEffect(() => {
    setView(defaultLayout);
  }, [defaultLayout]);

  const {
    employees,
    totalPages,
    totalRecords,
    isLoading,
    isFetching,
    isError,
    error: loadError,
    refetch,
    isRefetching,
    isDeleting,
    deleteEmployee,
    updateEmployee
  } = useEmployeeService({
    page,
    limit: PAGE_SIZE,
    search,
    departmentId: deptFilter,
    branchId: branchFilter,
    shiftId: shiftFilter,
    status: statusFilter,
    kind: kindFilter,
  });

  const { departments } = useDepartmentService();
  const { branches } = useBranchService();
  const { shifts } = useShiftService();
  const { data: devices } = useClientDevices();
  const byEmployee = useMemo(() => latestDeviceByEmployee(devices), [devices]);

  useEffect(() => {
    setHasMounted(true);
  }, []);

  // Server-side filtering is now handled by useEmployeeService parameters
  const pageData = employees;

  if (!hasMounted) return null;

  // One honest count for what is on screen. It used to read "25 total staff
  // members · 10 active (current page)", mixing the filtered total with a
  // count of whichever ten rows happened to be showing.
  const isFiltered = !!search.trim() || deptFilter !== "all" || branchFilter !== "all" || shiftFilter !== "all" || kindFilter !== "all";
  const headerCount = `${totalRecords} ${statusFilter === "all" ? "" : `${statusFilter} `}${totalRecords === 1 ? "employee" : "employees"}${isFiltered ? " match these filters" : ""}`;

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await deleteEmployee(deleteId);
      setDeleteId(null);
    } catch (error) {
      // Refused because the employee has attendance/salary/leave history (the
      // server has already explained why in a toast): go straight to the thing
      // they can do instead, rather than leaving them at a dead end.
      const res = (error as { response?: { status?: number; data?: { hasHistory?: boolean } } })?.response;
      if (res?.status === 409 && res.data?.hasHistory) {
        const emp = employees.find((e) => e._id === deleteId);
        setDeleteId(null);
        if (emp && emp.status !== "inactive") {
          setDeactivateTarget({ id: emp._id, name: emp.name || "this employee" });
          setDeactivateReason("");
        }
      }
    }
  };

  const toggleStatus = async (id: string, currentStatus: string, name?: string) => {
    if (currentStatus === "active") {
      // Deactivating — collect an optional reason to show the employee at login
      setDeactivateTarget({ id, name: name || "this employee" });
      setDeactivateReason("");
      return;
    }
    try {
      await updateEmployee({ id, data: { status: "active" } });
    } catch (error) { }
  };

  const confirmDeactivate = async () => {
    if (!deactivateTarget) return;
    setIsDeactivating(true);
    try {
      await updateEmployee({
        id: deactivateTarget.id,
        data: { status: "inactive", inactiveReason: deactivateReason.trim() }
      });
      setDeactivateTarget(null);
    } catch (error) {
    } finally {
      setIsDeactivating(false);
    }
  };

  const getEmployeeBranchName = (emp: any) => {
    if (emp.branchId && typeof emp.branchId === 'object' && emp.branchId.branchName) {
      return emp.branchId.branchName;
    }
    const bId = typeof emp.branchId === 'object' ? emp.branchId?._id : emp.branchId;
    if (bId) {
      const found = branches.find((b: any) => b._id === bId);
      if (found) return found.branchName;
    }
    if (emp.branchIds && emp.branchIds.length > 0) {
      const first = typeof emp.branchIds[0] === 'object' ? emp.branchIds[0]?._id : emp.branchIds[0];
      const found = branches.find((b: any) => b._id === first);
      if (found) return found.branchName;
    }
    return "Unassigned";
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Employee Directory"
        description={isError ? "Could not load the list" : headerCount}
        actions={
          canCreate ? (
            <div className="flex items-center gap-3">
              {seats?.limit != null && (
                <span className={`text-xs font-semibold ${atSeatLimit ? "text-amber-600" : "text-muted-foreground"}`}>
                  {seats.used} of {seats.limit} employees used on your plan (inactive included)
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                className="h-10 rounded-xl font-semibold gap-1.5"
                disabled={atSeatLimit}
                title={atSeatLimit ? "Your plan's employee limit is reached. Ask your provider to upgrade the plan to add more." : "Add many employees from an Excel or CSV file"}
                onClick={() => setImportOpen(true)}
              >
                <FileSpreadsheet className="h-4 w-4" /> Import from Excel
              </Button>
              {atSeatLimit ? (
                <ActionButton
                  variant="add"
                  showLabel
                  label="Add New Employee"
                  disabled
                  title="Your plan's employee limit is reached. Ask your provider to upgrade the plan to add more."
                />
              ) : (
                <ActionButton
                  variant="add"
                  showLabel
                  label="Add New Employee"
                  asChild
                >
                  <Link to="/employees/create" />
                </ActionButton>
              )}
            </div>
          ) : null
        }
      />

      {/* Filters Bar. Two filters per row on a phone: stacked one per row,
          the four filters and the search filled a 360x600 screen before the
          first employee. */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 py-1">
        <div className="flex flex-col md:flex-row items-center gap-3 w-full md:w-auto">
          <ViewToggle view={view} onViewChange={updateDefaultLayout} />

          <div className="grid grid-cols-2 w-full md:w-auto md:flex md:flex-wrap items-center gap-2">
            <Select value={deptFilter} onValueChange={(v) => { setDeptFilter(v); setPage(1); }}>
              <SelectTrigger className="w-full md:w-[180px] h-11 md:h-10 border border-primary/20 bg-primary/5 text-primary hover:bg-primary/10 rounded-xl text-[13px] font-medium transition-all gap-2 px-3 shadow-none">
                <Building2 className="hidden sm:block h-3.5 w-3.5 shrink-0" />
                <SelectValue placeholder="Department" />
              </SelectTrigger>
              <SelectContent className="rounded-xl border-border/60">
                <SelectItem value="all">All Departments</SelectItem>
                {departments.map((d: any) => (
                  <SelectItem key={d._id} value={d._id}>{d.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={branchFilter} onValueChange={(v) => { setBranchFilter(v); setPage(1); }}>
              <SelectTrigger className="w-full md:w-[170px] h-11 md:h-10 border border-info/20 bg-info/5 text-info hover:bg-info/10 rounded-xl text-[13px] font-medium transition-all gap-2 px-3 shadow-none">
                <MapPin className="hidden sm:block h-3.5 w-3.5 shrink-0" />
                <SelectValue placeholder="Branch" />
              </SelectTrigger>
              <SelectContent className="rounded-xl border-border/60">
                <SelectItem value="all">All Branches</SelectItem>
                {/* Branches carry `branchName`, not `name`: every option here
                    rendered blank, and so did the trigger after following a
                    Branches-page "N staff" link. */}
                {branches.map((b) => (
                  <SelectItem key={b._id} value={b._id}>{b.branchName}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={shiftFilter} onValueChange={(v) => { setShiftFilter(v); setPage(1); }}>
              <SelectTrigger className="w-full md:w-[160px] h-11 md:h-10 border border-warning/20 bg-warning/5 text-warning-foreground hover:bg-warning/10 rounded-xl text-[13px] font-medium transition-all gap-2 px-3 shadow-none">
                <Clock className="hidden sm:block h-3.5 w-3.5 shrink-0" />
                <SelectValue placeholder="Shift" />
              </SelectTrigger>
              <SelectContent className="rounded-xl border-border/60">
                <SelectItem value="all">All Shifts</SelectItem>
                {shifts.map((s) => (
                  <SelectItem key={s._id} value={s._id}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
              <SelectTrigger className="w-full md:w-[130px] h-11 md:h-10 border border-success/20 bg-success/5 text-success hover:bg-success/10 rounded-xl text-[13px] font-medium transition-all gap-2 px-3 shadow-none">
                <div className={cn("h-2 w-2 rounded-full", statusFilter === 'active' ? "bg-success" : statusFilter === 'inactive' ? "bg-muted-foreground" : "bg-primary")} />
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent className="rounded-xl border-border/60">
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
                <SelectItem value="all">All statuses</SelectItem>
              </SelectContent>
            </Select>

            <Select value={kindFilter} onValueChange={(v) => { setKindFilter(v); setPage(1); }}>
              <SelectTrigger aria-label="Employees or interns" className="w-full md:w-[140px] h-11 md:h-10 border border-sky-500/20 bg-sky-500/5 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 rounded-xl text-[13px] font-medium transition-all gap-2 px-3 shadow-none">
                <GraduationCap className="hidden sm:block h-3.5 w-3.5 shrink-0" />
                <SelectValue placeholder="Everyone" />
              </SelectTrigger>
              <SelectContent className="rounded-xl border-border/60">
                <SelectItem value="all">Everyone</SelectItem>
                <SelectItem value="staff">Employees</SelectItem>
                <SelectItem value="interns">Interns</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <FormInput
          placeholder="Search name or phone..."
          icon={Search}
          className="h-11 md:h-10 w-full md:w-[260px] shadow-none bg-background"
          containerClassName="w-full md:w-auto"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
        />
      </div>

      <AnimatePresence mode="wait">
        {isError && employees.length === 0 ? (
          // A failed load used to fall through to "No employees found -- try
          // adjusting your filters", which reads as an empty company.
          <OrgLoadError key="error" what="employees" error={loadError} onRetry={() => void refetch()} retrying={isRefetching} />
        ) : (isLoading || (employees.length === 0 && isFetching)) ? (
          <SkeletonLoader key="loading" type="table" count={PAGE_SIZE} />
        ) : view === "grid" ? (
          <motion.div
            key="grid"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="flex flex-col h-full"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {pageData.map((e, idx) => (
                <GridCard
                  key={e._id}
                  title={e.name}
                  subtitle={e.phone}
                  icon={
                    e.profileImage ? (
                      <img src={e.profileImage} alt={e.name} className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center rounded-full bg-linear-to-br from-primary/10 to-primary/5 text-primary text-[13px] font-black uppercase">
                        {e.name.split(" ").map((s) => s[0]).slice(0, 2).join("")}
                      </span>
                    )
                  }
                  className="group/card"
                  delay={idx * 0.05}
                  statusNode={
                    <Switch
                      checked={e.status === "active"}
                      onCheckedChange={() => toggleStatus(e._id, e.status, e.name)}
                      disabled={!canEdit}
                      aria-label={e.status === "active" ? `Deactivate ${e.name}` : `Activate ${e.name}`}
                      className="data-[state=checked]:bg-success shadow-sm"
                    />
                  }
                  onView={() => navigate({ to: "/employees/$employeeId", params: { employeeId: e._id } })}
                  onEdit={canEdit ? () => navigate({ to: "/employees/create", search: { employeeId: e._id } }) : undefined}
                  onDelete={canDelete ? () => setDeleteId(e._id) : undefined}
                  metaLeft={{ icon: Building2, label: (e.departmentId as any)?.name || "Not Assigned" }}
                  metaRight={{
                    icon: Calendar,
                    // The joining date the admin entered, not when the record
                    // was typed in (createdAt), which is what this used to show.
                    label: e.joiningDate
                      ? `Joined: ${toISTDateKey(e.joiningDate).split("-").reverse().join("-")}`
                      : "Joined: —"
                  }}
                >
                  <div className="flex items-center gap-1.5 mb-2">
                    <Clock className="h-3 w-3 text-muted-foreground/50 shrink-0" />
                    <span className="text-[11px] text-muted-foreground truncate">
                      {(e.shiftId as any)?.name || "No shift assigned"}
                    </span>
                  </div>
                  <InternBadge employee={e} />
                </GridCard>
              ))}
            </div>

            <Pagination
              page={page}
              totalPages={totalPages}
              onPageChange={setPage}
              totalRecords={totalRecords}
            />
          </motion.div>
        ) : (
          <motion.div
            key="list"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <DataTable
              headers={[
                <div key="emp" className="w-[200px]">Employee Details</div>,
                "Mobile", "Department", "Shift", "Branch / Location", "App Version", "Status", <div key="act" className="text-right">Actions</div>
              ]}
              isEmpty={pageData.length === 0}
              emptyMessage={
                <div className="flex flex-col items-center justify-center text-muted-foreground py-12 gap-2">
                  <UserCircle2 className="h-10 w-10 opacity-20" />
                  <p className="text-[14px] font-bold">No employees found</p>
                  <p className="text-[12px] opacity-60 max-w-[240px] text-center">Try adjusting your filters or search terms to find who you're looking for.</p>
                </div>
              }
              pagination={{
                page,
                totalPages,
                onPageChange: setPage,
                totalRecords: totalRecords
              }}
            >
              {pageData.map((e) => (
                <DataTableRow
                  key={e._id}
                  className="group hover:bg-primary/1.5 transition-colors border-b border-border/30 last:border-0"
                >
                  <DataTableCell isFirst>
                    <div className="flex items-center gap-3.5 py-1.5">
                      <Avatar className="h-10 w-10 shrink-0 shadow-sm border border-border/50 ring-2 ring-primary/5 group-hover:scale-105 transition-transform">
                        {e.profileImage ? (
                          <img src={e.profileImage} alt={e.name} className="h-full w-full object-cover" />
                        ) : (
                          <AvatarFallback className="bg-muted bg-linear-to-br from-primary/10 to-primary/5 text-primary text-[13px] font-black">
                            {e.name.split(" ").map((s) => s[0]).slice(0, 2).join("")}
                          </AvatarFallback>
                        )}
                      </Avatar>
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold text-foreground leading-tight mb-1 flex flex-wrap items-center gap-1.5">{e.name}<InternBadge employee={e} /></div>
                        <div className="flex items-center gap-4">
                          {/* No invented address: "emp@bot-hrms.com" stood in
                              for every employee without an email. */}
                          <div className="text-[11px] text-muted-foreground/70 flex items-center gap-1.5">
                            <Mail className="h-3.5 w-3.5 opacity-60" /> {e.email || "No email"}
                          </div>
                        </div>
                      </div>
                    </div>
                  </DataTableCell>
                  <DataTableCell className="text-[13px] font-bold text-foreground/80">
                    <div className="flex items-center gap-2">
                      <Phone className="h-3.5 w-3.5 text-primary/40" />
                      {e.phone}
                    </div>
                  </DataTableCell>
                  <DataTableCell>
                    <Badge variant="outline" className="text-[10px] font-black bg-primary/5 border-primary/20 px-2 py-0.5 text-primary uppercase tracking-wider">
                      {(e.departmentId as any)?.name || "Unassigned"}
                    </Badge>
                  </DataTableCell>
                  <DataTableCell>
                    {(e.shiftId as any)?.name ? (
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px] font-black bg-warning/5 border-warning/20 px-2 py-0.5 text-warning-foreground uppercase tracking-wider">
                          {(e.shiftId as any).name}
                        </Badge>
                        {((e as any).shiftIds?.length || 0) > 1 && (
                          <Badge variant="secondary" className="text-[10px] font-bold px-1.5 py-0">
                            +{(e as any).shiftIds.length - 1}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <span className="text-[12px] text-muted-foreground/60">Unassigned</span>
                    )}
                  </DataTableCell>
                  <DataTableCell className="text-[13px] font-medium text-muted-foreground">
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-muted-foreground/40" />
                      {getEmployeeBranchName(e)}
                      {((e as any).branchIds?.length || 0) > 1 && (
                        <Badge variant="secondary" className="text-[10px] font-bold px-1.5 py-0">
                          +{(e as any).branchIds.length - 1}
                        </Badge>
                      )}
                    </div>
                  </DataTableCell>
                  <DataTableCell className="text-[13px] font-medium text-muted-foreground">
                    {(() => {
                      const device = byEmployee.get(e._id);
                      if (!device?.appVersion) {
                        return <span className="text-[13px] text-muted-foreground/50 font-medium">—</span>;
                      }
                      return (
                        <span className="text-[12px] font-medium text-foreground">
                          {device.appVersion}
                          {device.appBuild ? (
                            <span className="text-muted-foreground text-[11px] ml-1">({device.appBuild})</span>
                          ) : null}
                        </span>
                      );
                    })()}
                  </DataTableCell>
                  <DataTableCell>
                    <div className="flex items-center gap-3">
                      <Switch
                        checked={e.status === "active"}
                        onCheckedChange={() => toggleStatus(e._id, e.status, e.name)}
                        disabled={!canEdit}
                        aria-label={e.status === "active" ? `Deactivate ${e.name}` : `Activate ${e.name}`}
                        className="data-[state=checked]:bg-success"
                      />
                      <span className={cn(
                        "text-[12px] font-bold",
                        e.status === "active" ? "text-success" : "text-muted-foreground"
                      )}>
                        {e.status === "active" ? "Active" : "Inactive"}
                      </span>
                    </div>
                  </DataTableCell>
                  <DataTableCell isLast>
                    <div className="flex items-center justify-end gap-1">
                      <ActionButton
                        variant="view"
                        tooltip="View Profile"
                        asChild
                      >
                        <Link to="/employees/$employeeId" params={{ employeeId: e._id }} />
                      </ActionButton>
                      {canEdit && (
                        <ActionButton
                          variant="edit"
                          tooltip="Edit Details"
                          asChild
                        >
                          <Link to="/employees/create" search={{ employeeId: e._id }} />
                        </ActionButton>
                      )}
                      {canDelete && (
                        <ActionButton
                          variant="delete"
                          tooltip="Delete Employee"
                          onClick={() => setDeleteId(e._id)}
                        />
                      )}
                    </div>
                  </DataTableCell>
                </DataTableRow>
              ))}
            </DataTable>
          </motion.div>
        )}
      </AnimatePresence>


      {/* Mounted only while open: it loads settings and the whole roster for
          its duplicate checks, which the list itself does not need. */}
      {importOpen && <EmployeeImportDialog open={importOpen} onOpenChange={setImportOpen} />}

      {/* Delete is only for employees with no history (someone added by
          mistake). The server refuses anyone with attendance, leave, salary,
          advance or expense records, and the page then offers Deactivate. */}
      <DeleteDialog
        open={!!deleteId}
        onOpenChange={(o) => !o && !isDeleting && setDeleteId(null)}
        onConfirm={handleDelete}
        isLoading={isDeleting}
        title={`Delete ${employees.find((e) => e._id === deleteId)?.name || "this employee"}?`}
        description="Only an employee with no attendance, leave or salary records yet (for example, someone added by mistake) can be deleted, and it cannot be undone. For anyone with history, deactivate them instead: their records are kept and they can no longer log in."
        cancelText="Keep Employee"
      />

      <Dialog open={!!deactivateTarget} onOpenChange={(o) => !o && setDeactivateTarget(null)}>
        <DialogContent className="rounded-2xl max-h-[90vh] flex flex-col">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-[18px] font-black tracking-tight">
              Deactivate {deactivateTarget?.name}?
            </DialogTitle>
            <DialogDescription className="text-[14px] text-muted-foreground">
              They won't be able to log in while inactive. Optionally add a reason —
              it will be shown to them on the login screen.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 flex-1 overflow-y-auto min-h-0">
            <Label htmlFor="deactivate-reason" className="text-xs font-bold text-muted-foreground/80">
              Reason (optional)
            </Label>
            <Textarea
              id="deactivate-reason"
              placeholder="e.g. Your account has been deactivated due to policy violation. Contact HR for details."
              value={deactivateReason}
              onChange={(e) => setDeactivateReason(e.target.value)}
              maxLength={300}
              rows={3}
              className="rounded-xl"
            />
          </div>
          <DialogFooter className="gap-2 mt-2 shrink-0">
            <Button
              variant="outline"
              className="rounded-xl"
              onClick={() => setDeactivateTarget(null)}
              disabled={isDeactivating}
            >
              Cancel
            </Button>
            {/* Not the trash can: deactivating keeps the record and can be undone. */}
            <ActionButton
              variant="destructive"
              icon={UserX}
              showLabel
              label="Deactivate"
              onClick={confirmDeactivate}
              disabled={isDeactivating}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
