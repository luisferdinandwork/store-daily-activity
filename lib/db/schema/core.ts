// lib/db/schema/core.ts
import {
  pgTable,
  text,
  timestamp,
  boolean,
  decimal,
  integer,
  unique,
  serial,
  index,
  jsonb,
} from 'drizzle-orm/pg-core';
import {
  attendanceStatusEnum,
  breakTypeEnum,
  cashCountSessionEnum,
  issueStatusEnum,
  storeStatusEnum,
} from './enums';
import { userRoles, employeeTypes, shifts } from './lookups';
// Lazy reference only (issues.store_visit_id) — store-visits.ts imports core too.
import { storeVisits } from './store-visits';

// ─── Area ─────────────────────────────────────────────────────────────────────

export const areas = pgTable('areas', {
  id:        serial('id').primaryKey(),
  name:      text('name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ─── Store ────────────────────────────────────────────────────────────────────

export const stores = pgTable('stores', {
  id: serial('id').primaryKey(),

  /**
   * Business Central / POS store code.
   * This must match ppQueryTransSalesEntries.storeNo, e.g. FF001, FS033.
   * Keep this separate from `name` so the display name can change without
   * breaking performance matching.
   */
  storeNo: text('store_no').notNull(),

  name:    text('name').notNull(),
  address: text('address').notNull(),

  latitude:        decimal('latitude',         { precision: 10, scale: 7 }),
  longitude:       decimal('longitude',        { precision: 10, scale: 7 }),
  geofenceRadiusM: decimal('geofence_radius_m',{ precision:  8, scale: 2 }).default('100'),

  areaId:           integer('area_id').references(() => areas.id).notNull(),
  pettyCashBalance: decimal('petty_cash_balance', { precision: 12, scale: 2 }).default('1000000'),

  /**
   * Business Central department dimension code (Dimension Values →
   * "SALES-02-01-001"). Back-office reference only — surfaced on the IT and
   * Finance panels and never sent to Ops/employee views. Nullable: stores that
   * predate the dimension list (or the DUMMY test store) have none.
   */
  deptCode: text('dept_code'),

  /**
   * The store's shared mailbox. "Lupa password" asks for it together with the
   * NIK, and every reset email (request received, the link, success) goes
   * here — see lib/db/utils/password-reset.ts. It also gets a copy of every
   * issue reported for the store (lib/db/utils/issues.ts). IT-only; stored lowercase.
   */
  email: text('email'),

  /**
   * Lifecycle (see lib/store-status.ts). Only `active` stores record
   * attendance / tasks / petty cash; `ready_to_open` is prep-only; `close`
   * is retired (the Audit close-out flow hangs off this later).
   * Change it through changeStoreStatus(), which also writes the history row.
   */
  status:          storeStatusEnum('status').default('active').notNull(),
  statusChangedAt: timestamp('status_changed_at'),
  closedAt:        timestamp('closed_at'),
  closeReason:     text('close_reason'),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  storeNoUnique:  unique('stores_store_no_unique').on(t.storeNo),
  deptCodeUnique: unique('stores_dept_code_unique').on(t.deptCode),
  areaIdx:        index('stores_area_idx').on(t.areaId),
  statusIdx:      index('stores_status_idx').on(t.status),
}));

/** See users.switchContext. */
export type SwitchContext = {
  originalHomeStoreId: number | null;
  originalAreaId: number | null;
  previewShiftId: number | null;
};

// ─── User ─────────────────────────────────────────────────────────────────────

export const users = pgTable('users', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),

  nik:      text('nik').notNull().unique(),
  name:     text('name').notNull(),
  password: text('password').notNull(),

  /**
   * Work mailbox, optional for every account. Back-office users get an email
   * copy when an issue is reported to them (lib/db/utils/issues.ts); a user
   * without one is notified in-app only.
   */
  email: text('email'),

  /** Self-service profile picture (Biznet NOS URL). Null = show initials. */
  avatarUrl: text('avatar_url'),

  /**
   * When the password was last set/changed. Drives the 90-day "please change
   * your password" nudge (notification + banner) for every non-IT role — see
   * lib/db/utils/password-policy.ts. Defaults to now() so existing rows get a
   * full grace period from the day the column ships, and gets bumped whenever
   * the user changes their own password or an admin resets it.
   */
  passwordChangedAt: timestamp('password_changed_at').defaultNow().notNull(),

  roleId:         integer('role_id').references(() => userRoles.id).notNull(),
  employeeTypeId: integer('employee_type_id').references(() => employeeTypes.id),

  /**
   * Set only for an IT user who has temporarily switched their own account
   * into another role to preview it — holds their real IT role/employeeType
   * so they can switch back. Null under normal operation.
   */
  switchedFromRoleId:         integer('switched_from_role_id').references(() => userRoles.id),
  switchedFromEmployeeTypeId: integer('switched_from_employee_type_id').references(() => employeeTypes.id),
  /**
   * Preview context for that switch: the real homeStoreId/areaId to restore on
   * return, plus the shift an employee-preview works (drives the auto-created
   * daily schedule — lib/role-preview.ts). Null when not previewing.
   */
  switchContext: jsonb('switch_context').$type<SwitchContext | null>(),

  homeStoreId: integer('home_store_id').references(() => stores.id),
  areaId:      integer('area_id').references(() => areas.id),

  isActive: boolean('is_active').default(true).notNull(),

  /**
   * Set when IT deleted the account but history it can't lose still points at
   * it (cash records, shared store tasks, …): the row stays as a hidden,
   * inactive stub with its NIK released, so that history keeps its name.
   * Accounts with nothing left are removed outright — see
   * lib/db/utils/user-deletion.ts. Every user list skips these rows.
   */
  deletedAt: timestamp('deleted_at'),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  nikIdx:       index('users_nik_idx').on(t.nik),
  homeStoreIdx: index('users_home_store_idx').on(t.homeStoreId),
  areaIdx:      index('users_area_idx').on(t.areaId),
}));

// ─── Business Central API Settings ───────────────────────────────────────────

export const businessCentralSettings = pgTable('business_central_settings', {
  id: serial('id').primaryKey(),

  code: text('code').notNull().default('sales_entries'),
  name: text('name').notNull().default('Business Central Sales Entries'),

  apiUrl:      text('api_url').notNull(),
  username:    text('username'),
  password:    text('password'),
  bearerToken: text('bearer_token'),
  authType:    text('auth_type').default('basic').notNull(),

  isActive: boolean('is_active').default(true).notNull(),

  createdBy: text('created_by').references(() => users.id),
  updatedBy: text('updated_by').references(() => users.id),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  codeUnique: unique('business_central_settings_code_unique').on(t.code),
  activeIdx:  index('business_central_settings_active_idx').on(t.isActive),
}));

// ─── Store status history ─────────────────────────────────────────────────────
// One row per lifecycle change (ready_to_open → active → close, or a reopen).
// `fromStatus` is null for the row written when a store is first created with
// a non-default status. The Audit close-out (next phase) reads/extends this.

export const storeStatusHistory = pgTable('store_status_history', {
  id:         serial('id').primaryKey(),
  storeId:    integer('store_id').references(() => stores.id, { onDelete: 'cascade' }).notNull(),
  fromStatus: storeStatusEnum('from_status'),
  toStatus:   storeStatusEnum('to_status').notNull(),
  changedBy:  text('changed_by').references(() => users.id),
  note:       text('note'),
  createdAt:  timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  storeIdx: index('store_status_history_store_idx').on(t.storeId, t.createdAt),
}));

// ─── Store storage locations ──────────────────────────────────────────────────
// Extra geotags for a store's storage (a stock room far from the shop floor,
// another floor of the mall, a warehouse next door). Used ONLY by Item
// Receiving (Terima Fisik on the Transfer page): there the employee may stand
// in the store's own fence OR any of these. Every other task and attendance
// check-in keeps using stores.latitude/longitude. IT-only, edited in Store
// Management — rules in lib/store-storage-locations.ts.

export const storeStorageLocations = pgTable('store_storage_locations', {
  id:              serial('id').primaryKey(),
  storeId:         integer('store_id').references(() => stores.id, { onDelete: 'cascade' }).notNull(),
  /** Shown to staff and IT, e.g. "Gudang lantai 3". */
  name:            text('name').notNull(),
  latitude:        decimal('latitude',          { precision: 10, scale: 7 }).notNull(),
  longitude:       decimal('longitude',         { precision: 10, scale: 7 }).notNull(),
  geofenceRadiusM: decimal('geofence_radius_m', { precision:  8, scale: 2 }).default('100').notNull(),
  /** IT user who last saved it (plain id — no FK, so deleting that user never blocks). */
  updatedBy:       text('updated_by'),
  createdAt:       timestamp('created_at').defaultNow().notNull(),
  updatedAt:       timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  storeIdx: index('store_storage_locations_store_idx').on(t.storeId),
}));

export type StoreStorageLocation = typeof storeStorageLocations.$inferSelect;

// ─── User Store / Role Assignment History ─────────────────────────────────────

export const userStoreAssignments = pgTable('user_store_assignments', {
  id: serial('id').primaryKey(),

  userId:  text('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  storeId: integer('store_id').references(() => stores.id).notNull(),
  areaId:  integer('area_id').references(() => areas.id),
  roleId:  integer('role_id').references(() => userRoles.id).notNull(),
  employeeTypeId: integer('employee_type_id').references(() => employeeTypes.id),

  effectiveFrom: timestamp('effective_from').defaultNow().notNull(),
  effectiveTo:   timestamp('effective_to'),

  isActive:    boolean('is_active').default(true).notNull(),
  isTemporary: boolean('is_temporary').default(false).notNull(),

  previousStoreId:        integer('previous_store_id').references(() => stores.id),
  previousAreaId:         integer('previous_area_id').references(() => areas.id),
  previousRoleId:         integer('previous_role_id').references(() => userRoles.id),
  previousEmployeeTypeId: integer('previous_employee_type_id').references(() => employeeTypes.id),

  revertedAt: timestamp('reverted_at'),
  assignedBy: text('assigned_by').references(() => users.id),
  notes:      text('notes'),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  userActiveIdx:  index('user_store_assignments_user_active_idx').on(t.userId, t.isActive),
  storeActiveIdx: index('user_store_assignments_store_active_idx').on(t.storeId, t.isActive),
  tempExpiryIdx:  index('user_store_assignments_temp_expiry_idx').on(t.isTemporary, t.isActive, t.effectiveTo),
}));

// ─── Monthly Schedule ─────────────────────────────────────────────────────────

export const monthlySchedules = pgTable('monthly_schedules', {
  id:         serial('id').primaryKey(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  yearMonth:  text('year_month').notNull(),
  importedBy: text('imported_by').references(() => users.id),
  note:       text('note'),
  createdAt:  timestamp('created_at').defaultNow().notNull(),
  updatedAt:  timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniq: unique().on(t.storeId, t.yearMonth),
}));

export const monthlyScheduleEntries = pgTable('monthly_schedule_entries', {
  id:                serial('id').primaryKey(),
  monthlyScheduleId: integer('monthly_schedule_id').references(() => monthlySchedules.id, { onDelete: 'cascade' }).notNull(),
  userId:            text('user_id').references(() => users.id).notNull(),
  storeId:           integer('store_id').references(() => stores.id).notNull(),
  date:              timestamp('date').notNull(),
  shiftId:           integer('shift_id').references(() => shifts.id),
  isOff:             boolean('is_off').default(false).notNull(),
  isLeave:           boolean('is_leave').default(false).notNull(),
  createdAt:         timestamp('created_at').defaultNow().notNull(),
  updatedAt:         timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniq: unique().on(t.monthlyScheduleId, t.userId, t.date),
}));

// ─── Daily Schedule (materialised) ───────────────────────────────────────────

export const schedules = pgTable('schedules', {
  id:                     serial('id').primaryKey(),
  userId:                 text('user_id').references(() => users.id).notNull(),
  storeId:                integer('store_id').references(() => stores.id).notNull(),
  shiftId:                integer('shift_id').references(() => shifts.id).notNull(),
  date:                   timestamp('date').notNull(),
  monthlyScheduleEntryId: integer('monthly_schedule_entry_id').references(() => monthlyScheduleEntries.id),
  isHoliday:              boolean('is_holiday').default(false),
  createdAt:              timestamp('created_at').defaultNow().notNull(),
  updatedAt:              timestamp('updated_at').defaultNow().notNull(),
});

// ─── Attendance ───────────────────────────────────────────────────────────────

export const attendance = pgTable('attendance', {
  id:           serial('id').primaryKey(),
  scheduleId:   integer('schedule_id').references(() => schedules.id).notNull().unique(),
  userId:       text('user_id').references(() => users.id).notNull(),
  storeId:      integer('store_id').references(() => stores.id).notNull(),
  date:         timestamp('date').notNull(),
  shiftId:      integer('shift_id').references(() => shifts.id).notNull(),
  status:       attendanceStatusEnum('status').default('present').notNull(),
  checkInTime:  timestamp('check_in_time'),
  checkOutTime: timestamp('check_out_time'),
  onBreak:      boolean('on_break').default(false).notNull(),
  notes:        text('notes'),
  recordedBy:   text('recorded_by').references(() => users.id),
  createdAt:    timestamp('created_at').defaultNow().notNull(),
  updatedAt:    timestamp('updated_at').defaultNow().notNull(),
});

export const breakSessions = pgTable('break_sessions', {
  id:           serial('id').primaryKey(),
  attendanceId: integer('attendance_id').references(() => attendance.id, { onDelete: 'cascade' }).notNull(),
  userId:       text('user_id').references(() => users.id).notNull(),
  storeId:      integer('store_id').references(() => stores.id).notNull(),
  breakType:    breakTypeEnum('break_type').notNull(),
  breakOutTime: timestamp('break_out_time').notNull(),
  returnTime:   timestamp('return_time'),
  cashOut:      decimal('cash_out', { precision: 12, scale: 2 }).notNull(),
  cashIn:       decimal('cash_in',  { precision: 12, scale: 2 }),
  createdAt:    timestamp('created_at').defaultNow().notNull(),
  updatedAt:    timestamp('updated_at').defaultNow().notNull(),
});

// ─── Store cash count (cashier count + buddy selfie) ──────────────────────────
//
// Once per store per calendar day per SOP session (lib/cash-count-sessions.ts:
// Pagi, Siang 1, Siang 2, Sore, Malam): an employee counts the total cash in
// the cashier drawer, picks a colleague also scheduled that day as a witness,
// and the two take a selfie together. Not tied to any shift (checkout never
// waits for it). `date` is the UTC-midnight day bucket,
// same as attendance/schedules. `shiftId` is the counter's shift (provenance).
export const storeCashCounts = pgTable('store_cash_counts', {
  id:      serial('id').primaryKey(),
  storeId: integer('store_id').references(() => stores.id).notNull(),
  date:    timestamp('date').notNull(),
  // Default only for rows from builds before sessions existed (their single
  // daily count = Pagi); submitStoreCashCount always sets it explicitly.
  session: cashCountSessionEnum('session').default('pagi').notNull(),
  shiftId: integer('shift_id').references(() => shifts.id).notNull(),

  totalAmount: decimal('total_amount', { precision: 12, scale: 2 }).notNull(),

  countedByUserId:     text('counted_by_user_id').references(() => users.id).notNull(),
  countedByScheduleId: integer('counted_by_schedule_id').references(() => schedules.id, { onDelete: 'set null' }),
  witnessUserId:       text('witness_user_id').references(() => users.id).notNull(),

  selfiePhoto: text('selfie_photo').notNull(),
  notes:       text('notes'),

  completedAt: timestamp('completed_at').defaultNow().notNull(),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqStoreDateSession: unique('store_cash_counts_store_date_session_unique').on(t.storeId, t.date, t.session),
  storeDateIdx:  index('store_cash_counts_store_date_idx').on(t.storeId, t.date),
}));

// ─── Issues ──────────────────────────────────────────────────────────────────

export const issues = pgTable('issues', {
  id:          serial('id').primaryKey(),
  title:       text('title').notNull(),
  description: text('description').notNull(),

  userId:           text('user_id').references(() => users.id).notNull(),
  storeId:          integer('store_id').references(() => stores.id).notNull(),
  assignedToRoleId: integer('assigned_to_role_id').references(() => userRoles.id).notNull(),

  status:         issueStatusEnum('status').default('reported').notNull(),
  attachmentUrls: text('attachment_urls'),

  // Berita Acara — one-time evidence upload the reporter can attach at ANY
  // status, including draft (even after completed/solved).
  baAttachmentUrls: text('ba_attachment_urls'),
  baUploadedBy:     text('ba_uploaded_by').references(() => users.id),
  baUploadedAt:     timestamp('ba_uploaded_at'),

  // OPS marks "completed" first; the reporter then gives final sign-off with "solved".
  solvedBy: text('solved_by').references(() => users.id),
  solvedAt: timestamp('solved_at'),

  reviewedBy: text('reviewed_by').references(() => users.id),
  reviewedAt: timestamp('reviewed_at'),

  // Set when Ops raised the issue during a Visit Toko (migration 0058): the
  // issue belongs to the VISITED store and starts In Review. NULL = a store issue.
  storeVisitId: text('store_visit_id').references(() => storeVisits.id, { onDelete: 'set null' }),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  reporterIdx:     index('issues_reporter_idx').on(t.userId),
  storeVisitIdx:   index('issues_store_visit_idx').on(t.storeVisitId),
  storeIdx:        index('issues_store_idx').on(t.storeId),
  assignedRoleIdx: index('issues_assigned_role_idx').on(t.assignedToRoleId),
  statusIdx:       index('issues_status_idx').on(t.status),
}));

export const issueRoleAssignments = pgTable('issue_role_assignments', {
  id: serial('id').primaryKey(),

  issueId: integer('issue_id').references(() => issues.id, { onDelete: 'cascade' }).notNull(),
  roleId:  integer('role_id').references(() => userRoles.id, { onDelete: 'cascade' }).notNull(),

  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  uniqIssueRole: unique('issue_role_assignments_issue_role_unique').on(t.issueId, t.roleId),
  issueIdx:      index('issue_role_assignments_issue_idx').on(t.issueId),
  roleIdx:       index('issue_role_assignments_role_idx').on(t.roleId),
}));

export const dailyReports = pgTable('daily_reports', {
  id:            serial('id').primaryKey(),
  type:          text('type').notNull(),
  date:          timestamp('date').notNull(),
  actualAmount:  decimal('actual_amount',  { precision: 12, scale: 2 }).notNull(),
  roundedAmount: decimal('rounded_amount', { precision: 12, scale: 2 }).notNull(),
  userId:        text('user_id').references(() => users.id).notNull(),
  storeId:       integer('store_id').references(() => stores.id).notNull(),
  issueId:       integer('issue_id').references(() => issues.id),
  status:        text('status').default('draft').notNull(),
  verifiedBy:    text('verified_by').references(() => users.id),
  verifiedAt:    timestamp('verified_at'),
  createdAt:     timestamp('created_at').defaultNow().notNull(),
  updatedAt:     timestamp('updated_at').defaultNow().notNull(),
});

// ─── Types ───────────────────────────────────────────────────────────────────
//
// NOTE: PettyCashTransaction types are now in petty-cash.ts.
// pettyCashTransactions was removed from this file.

export type Area                    = typeof areas.$inferSelect;
export type Store                   = typeof stores.$inferSelect;
export type User                    = typeof users.$inferSelect;
export type NewUser                 = typeof users.$inferInsert;
export type UserStoreAssignment     = typeof userStoreAssignments.$inferSelect;
export type NewUserStoreAssignment  = typeof userStoreAssignments.$inferInsert;
export type MonthlySchedule         = typeof monthlySchedules.$inferSelect;
export type NewMonthlySchedule      = typeof monthlySchedules.$inferInsert;
export type MonthlyScheduleEntry    = typeof monthlyScheduleEntries.$inferSelect;
export type NewMonthlyScheduleEntry = typeof monthlyScheduleEntries.$inferInsert;
export type Schedule                = typeof schedules.$inferSelect;
export type Attendance              = typeof attendance.$inferSelect;
export type BreakSession            = typeof breakSessions.$inferSelect;
export type StoreCashCount          = typeof storeCashCounts.$inferSelect;
export type NewStoreCashCount       = typeof storeCashCounts.$inferInsert;
export type Issue                   = typeof issues.$inferSelect;
export type NewIssue                = typeof issues.$inferInsert;
export type IssueRoleAssignment     = typeof issueRoleAssignments.$inferSelect;
export type NewIssueRoleAssignment  = typeof issueRoleAssignments.$inferInsert;
export type BusinessCentralSetting    = typeof businessCentralSettings.$inferSelect;
export type NewBusinessCentralSetting = typeof businessCentralSettings.$inferInsert;
export type DailyReport             = typeof dailyReports.$inferSelect;