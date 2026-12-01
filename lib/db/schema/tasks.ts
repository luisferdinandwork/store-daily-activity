// lib/db/schema/tasks.ts
import {
  pgTable,
  serial,
  text,
  timestamp,
  boolean,
  decimal,
  integer,
  jsonb,
  unique,
  index,
} from 'drizzle-orm/pg-core';
import { taskStatusEnum } from './enums';
import { schedules, users, stores, issues } from './core';
import { shifts } from './lookups';
import { itemTransferOrders } from './item-transfers';
import { storeClosingHoldCategories } from './templates';

// ─────────────────────────────────────────────────────────────────────────────
// MORNING TASKS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Store Opening Task  (morning, shared)
 *
 * Checklist items:
 *   loginPos          → Log-in POS / open cashier computer  (+ cashierDesk photos)
 *   checkAbsenSunfish → Tarik & cek absen di Sunfish
 *   tarikSohSales     → Tarik SOH & sales
 *   fiveR             → 5R store cleaning check
 *                        Each of the 5 areas requires min 1, max 2 photos:
 *                          fiveRAreaKasirPhotos     – Area Kasir
 *                          fiveRAreaDepanPhotos     – Depan Toko
 *                          fiveRAreaKananPhotos     – Sisi Kanan
 *                          fiveRAreaKiriPhotos      – Sisi Kiri
 *                          fiveRAreaGudangPhotos    – Gudang
 *   cekLamp           → Check all lights on
 *   cekSoundSystem    → Check sound system
 *
 * Photos (non-checklist):
 *   cashDrawerPhotos  → JSON array, min 1 max 2  (repurposed for cashier desk)
 *
 * NOTE: cekBanner and all banner photo columns have been removed.
 */
export const storeOpeningTasks = pgTable('store_opening_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  loginPos:          boolean('login_pos').default(false).notNull(),
  checkAbsenSunfish: boolean('check_absen_sunfish').default(false).notNull(),
  tarikSohSales:     boolean('tarik_soh_sales').default(false).notNull(),
  fiveR:             boolean('five_r').default(false).notNull(),

  fiveRAreaKasirPhotos:  text('five_r_area_kasir_photos'),
  fiveRAreaDepanPhotos:  text('five_r_area_depan_photos'),
  fiveRAreaKananPhotos:  text('five_r_area_kanan_photos'),
  fiveRAreaKiriPhotos:   text('five_r_area_kiri_photos'),
  fiveRAreaGudangPhotos: text('five_r_area_gudang_photos'),

  cekLamp:        boolean('cek_lamp').default(false).notNull(),
  cekSoundSystem: boolean('cek_sound_system').default(false).notNull(),

  cashDrawerPhotos: text('cash_drawer_photos'),

  loginPosBy: text('login_pos_by').references(() => users.id),
  loginPosAt: timestamp('login_pos_at'),

  checkAbsenSunfishBy: text('check_absen_sunfish_by').references(() => users.id),
  checkAbsenSunfishAt: timestamp('check_absen_sunfish_at'),

  tarikSohSalesBy: text('tarik_soh_sales_by').references(() => users.id),
  tarikSohSalesAt: timestamp('tarik_soh_sales_at'),

  fiveRBy: text('five_r_by').references(() => users.id),
  fiveRAt: timestamp('five_r_at'),

  fiveRAreaKasirBy: text('five_r_kasir_by').references(() => users.id),
  fiveRAreaKasirAt: timestamp('five_r_kasir_at'),
  fiveRAreaKasirPhotoActors: text('five_r_area_kasir_photo_actors'),

  fiveRAreaDepanBy: text('five_r_depan_by').references(() => users.id),
  fiveRAreaDepanAt: timestamp('five_r_depan_at'),
  fiveRAreaDepanPhotoActors: text('five_r_area_depan_photo_actors'),

  fiveRAreaKananBy: text('five_r_kanan_by').references(() => users.id),
  fiveRAreaKananAt: timestamp('five_r_kanan_at'),
  fiveRAreaKananPhotoActors: text('five_r_area_kanan_photo_actors'),

  fiveRAreaKiriBy: text('five_r_kiri_by').references(() => users.id),
  fiveRAreaKiriAt: timestamp('five_r_kiri_at'),
  fiveRAreaKiriPhotoActors: text('five_r_area_kiri_photo_actors'),

  fiveRAreaGudangBy: text('five_r_gudang_by').references(() => users.id),
  fiveRAreaGudangAt: timestamp('five_r_gudang_at'),
  fiveRAreaGudangPhotoActors: text('five_r_area_gudang_photo_actors'),

  cekLampBy: text('cek_lamp_by').references(() => users.id),
  cekLampAt: timestamp('cek_lamp_at'),

  cekSoundSystemBy: text('cek_sound_system_by').references(() => users.id),
  cekSoundSystemAt: timestamp('cek_sound_system_at'),

  cashDrawerBy: text('cash_drawer_by').references(() => users.id),
  cashDrawerAt: timestamp('cash_drawer_at'),

  completedBy: text('completed_by').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id),


  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqStoreDate: unique('store_opening_tasks_store_date_unique').on(t.storeId, t.date),
}));

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Store Front Task  (morning, shared)
 */
export const storeFrontTasks = pgTable('store_front_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),
 
  // JSON array of URLs — min 1 max 3
  // Both staff should appear in at least one photo together in front of the store
  storefrontPhotos:       text('storefront_photos'),
  rollingDoorClosedPhoto: text('rolling_door_closed_photo'),

  claimedBy: text('claimed_by').references(() => users.id),
  claimedAt: timestamp('claimed_at', { mode: 'date' }),
  completedBy: text('completed_by').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id),
 
  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),
 
  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqStoreDate: unique('store_front_tasks_store_date_unique').on(t.storeId, t.date),
}));

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Setoran Task  (morning, shared)
 */
export const setoranTasks = pgTable('setoran_tasks', {
  id:         serial('id').primaryKey(),
  // Null only for a setoran IT filled in afterwards for a day with no usable
  // schedule (Koreksi Setoran → Tambah) — such a row is independent of the
  // schedule, so replacing/deleting schedules can't wipe it.
  scheduleId: integer('schedule_id').references(() => schedules.id),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  expectedAmount:          decimal('expected_amount',           { precision: 12, scale: 2 }),
  carriedDeficit:          decimal('carried_deficit',           { precision: 12, scale: 2 }).default('0').notNull(),
  carriedDeficitFetchedAt: timestamp('carried_deficit_fetched_at'),
  amount:                  decimal('amount',                    { precision: 12, scale: 2 }),
  resiPhoto:               text('resi_photo'),
  atmCardSelfiePhoto:      text('atm_card_selfie_photo'),
  unpaidAmount:            decimal('unpaid_amount',             { precision: 12, scale: 2 }).default('0').notNull(),

  /**
   * Set when the store genuinely had no setoran that day (uang diterima = 0 and
   * no carried sisa big enough to deposit). The task still completes normally
   * with amount = 0; resi + ATM selfie photos are not required in this case. Read by Ops/Finance/PIC to
   * show "Tidak ada setoran" instead of treating it as missing evidence.
   */
  isNoSetoran:             boolean('is_no_setoran').default(false).notNull(),

  /**
   * Photo of the remaining/uncollected setoran cash ("Foto sisa setoran").
   * Required together with atmCardPhoto instead of resi + ATM selfie when the
   * total cash drawer (uang aktual diterima + sisa kemarin) is below Rp 50.000
   * (SETORAN_SMALL_THRESHOLD in lib/setoran-review.ts) — the deposit stays 0 and
   * the money carries over.
   * Column kept as cashier_photo (pre-dates the "sisa setoran" wording).
   */
  cashierPhoto:            text('cashier_photo'),

  /** Photo of the ATM/debit card — paired with cashierPhoto for small setoran. */
  atmCardPhoto:            text('atm_card_photo'),

  /**
   * LEGACY — "Foto Jumlah Sales Cash" is no longer asked (removed 2026-11-10); nothing
   * reads or writes these three columns. Kept so existing rows/migration 0042 stay valid;
   * the 60-day photo cleanup still sweeps any photo already stored here.
   */
  salesCashPhoto:          text('sales_cash_photo'),
  salesCashPhotoBy:        text('sales_cash_photo_by').references(() => users.id),
  salesCashPhotoAt:        timestamp('sales_cash_photo_at', { mode: 'date' }),

  actualReceivedAmountBy: text('actual_received_amount_by').references(() => users.id),
  actualReceivedAmountAt: timestamp('actual_received_amount_at', { mode: 'date' }),
  storedAmountBy: text('stored_amount_by').references(() => users.id),
  storedAmountAt: timestamp('stored_amount_at', { mode: 'date' }),
  resiPhotoBy: text('resi_photo_by').references(() => users.id),
  resiPhotoAt: timestamp('resi_photo_at', { mode: 'date' }),
  atmCardSelfiePhotoBy: text('atm_card_selfie_photo_by').references(() => users.id),
  atmCardSelfiePhotoAt: timestamp('atm_card_selfie_photo_at', { mode: 'date' }),
  cashierPhotoBy: text('cashier_photo_by').references(() => users.id),
  cashierPhotoAt: timestamp('cashier_photo_at', { mode: 'date' }),
  atmCardPhotoBy: text('atm_card_photo_by').references(() => users.id),
  atmCardPhotoAt: timestamp('atm_card_photo_at', { mode: 'date' }),
  notesBy: text('notes_by').references(() => users.id),
  notesAt: timestamp('notes_at', { mode: 'date' }),
  completedBy: text('completed_by').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqStoreDate: unique('setoran_tasks_store_date_unique').on(t.storeId, t.date),
}));

export const setoranMoneyStorage = pgTable('setoran_money_storage', {
  id: serial('id').primaryKey(),

  taskId: integer('task_id')
    .references(() => setoranTasks.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),

  scheduleId: integer('schedule_id').references(() => schedules.id),
  userId: text('user_id').references(() => users.id).notNull(),
  storeId: integer('store_id').references(() => stores.id).notNull(),
  shiftId: integer('shift_id').references(() => shifts.id).notNull(),
  date: timestamp('date').notNull(),

  // Uang aktual yang diterima store hari itu.
  // Backward compatible with old setoranTasks.expectedAmount.
  actualReceivedAmount: decimal('actual_received_amount', { precision: 12, scale: 2 }).notNull(),

  // Unpaid dari setoran sebelumnya.
  previousUnpaidAmount: decimal('previous_unpaid_amount', { precision: 12, scale: 2 }).default('0').notNull(),

  // actualReceivedAmount + previousUnpaidAmount.
  requiredStoreAmount: decimal('required_store_amount', { precision: 12, scale: 2 }).notNull(),

  // Uang aktual yang disetor/disimpan hari itu.
  // Backward compatible with old setoranTasks.amount.
  storedAmount: decimal('stored_amount', { precision: 12, scale: 2 }).notNull(),

  // requiredStoreAmount - storedAmount. This becomes the next morning carry-forward.
  unpaidAmount: decimal('unpaid_amount', { precision: 12, scale: 2 }).default('0').notNull(),

  /** Mirrors setoranTasks.isNoSetoran at the time this ledger row was written. */
  isNoSetoran: boolean('is_no_setoran').default(false).notNull(),

  resiPhoto: text('resi_photo'),
  atmCardSelfiePhoto: text('atm_card_selfie_photo'),
  cashierPhoto: text('cashier_photo'),
  atmCardPhoto: text('atm_card_photo'),
  /** LEGACY — mirrors setoranTasks.salesCashPhoto (no longer written). */
  salesCashPhoto: text('sales_cash_photo'),
  salesCashPhotoBy: text('sales_cash_photo_by').references(() => users.id),
  salesCashPhotoAt: timestamp('sales_cash_photo_at', { mode: 'date' }),
  notes: text('notes'),

  actualReceivedAmountBy: text('actual_received_amount_by').references(() => users.id),
  actualReceivedAmountAt: timestamp('actual_received_amount_at', { mode: 'date' }),
  storedAmountBy: text('stored_amount_by').references(() => users.id),
  storedAmountAt: timestamp('stored_amount_at', { mode: 'date' }),
  resiPhotoBy: text('resi_photo_by').references(() => users.id),
  resiPhotoAt: timestamp('resi_photo_at', { mode: 'date' }),
  atmCardSelfiePhotoBy: text('atm_card_selfie_photo_by').references(() => users.id),
  atmCardSelfiePhotoAt: timestamp('atm_card_selfie_photo_at', { mode: 'date' }),
  cashierPhotoBy: text('cashier_photo_by').references(() => users.id),
  cashierPhotoAt: timestamp('cashier_photo_at', { mode: 'date' }),
  atmCardPhotoBy: text('atm_card_photo_by').references(() => users.id),
  atmCardPhotoAt: timestamp('atm_card_photo_at', { mode: 'date' }),
  notesBy: text('notes_by').references(() => users.id),
  notesAt: timestamp('notes_at', { mode: 'date' }),
  completedBy: text('completed_by').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqStoreDate: unique('setoran_money_storage_store_date_unique').on(t.storeId, t.date),
  storeDateIdx: index('setoran_money_storage_store_date_idx').on(t.storeId, t.date),
}));

/**
 * IT corrections of a submitted setoran (lib/db/utils/setoran-correction.ts).
 * One row per correction: the day's amounts before/after, the reason, and the
 * later days whose carry-over was recalculated as a result. The ledger rows
 * themselves are overwritten in place — this table is the only record of the
 * original figures.
 */
export interface SetoranCorrectionCascadeJson {
  taskId: number;
  /** YYYY-MM-DD of the recalculated day. */
  date: string;
  /** [before, after] — sisa kemarin. */
  carryIn: [number, number];
  /** [before, after] — sisa hari itu. */
  unpaid: [number, number];
}

export const setoranCorrections = pgTable('setoran_corrections', {
  id: serial('id').primaryKey(),

  taskId: integer('task_id').references(() => setoranTasks.id, { onDelete: 'cascade' }).notNull(),
  storeId: integer('store_id').references(() => stores.id).notNull(),
  /** Day bucket of the corrected setoran (copy of setoran_tasks.date). */
  date: timestamp('date').notNull(),

  /** 'correct' = amounts of a submitted day changed; 'create' = IT filled in a day that had none (before = 0 / 0 / sisa kemarin). */
  kind: text('kind').$type<'correct' | 'create'>().default('correct').notNull(),
  reason: text('reason').notNull(),

  beforeReceived: decimal('before_received', { precision: 12, scale: 2 }).notNull(),
  beforeStored:   decimal('before_stored',   { precision: 12, scale: 2 }).notNull(),
  beforeUnpaid:   decimal('before_unpaid',   { precision: 12, scale: 2 }).notNull(),
  afterReceived:  decimal('after_received',  { precision: 12, scale: 2 }).notNull(),
  afterStored:    decimal('after_stored',    { precision: 12, scale: 2 }).notNull(),
  afterUnpaid:    decimal('after_unpaid',    { precision: 12, scale: 2 }).notNull(),

  /** Whether Finance had already verified the day (the correction resets it). */
  wasVerified: boolean('was_verified').default(false).notNull(),
  /** Later days recalculated by the correction (carry-over chain). */
  cascade: jsonb('cascade').$type<SetoranCorrectionCascadeJson[]>().default([]).notNull(),

  correctedBy: text('corrected_by').references(() => users.id).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  storeIdx: index('setoran_corrections_store_idx').on(t.storeId, t.createdAt),
  taskIdx: index('setoran_corrections_task_idx').on(t.taskId),
}));

export type SetoranCorrection = typeof setoranCorrections.$inferSelect;
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cek Bin Task  (morning, shared) — schema-only placeholder
 */
export const cekBinTasks = pgTable('cek_bin_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date', { mode: 'date' }).notNull(),

  // Snapshot from store_bins at the time the task is created/submitted.
  totalStoreBins:      integer('total_store_bins').default(0).notNull(),
  minimumBinsToCheck:  integer('minimum_bins_to_check').default(0).notNull(),
  checkedBinsCount:    integer('checked_bins_count').default(0).notNull(),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at', { mode: 'date' }),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at', { mode: 'date' }),
  createdAt:   timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt:   timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (t) => ({
  uniqStoreDate: unique('cek_bin_tasks_store_date_unique').on(t.storeId, t.date),
  storeDateIdx: index('cek_bin_tasks_store_date_idx').on(t.storeId, t.date),
}));

export const storeBins = pgTable('store_bins', {
  id:      serial('id').primaryKey(),
  storeId: integer('store_id').references(() => stores.id).notNull(),

  // User requested columns:
  // BIN | QTY BC | QTY SESUAI BIN | QTY TIDAK SESUAI BIN | NAMA
  bin:                text('bin').notNull(),
  qtyBc:              integer('qty_bc').default(0).notNull(),
  qtySesuaiBin:       integer('qty_sesuai_bin').default(0).notNull(),
  qtyTidakSesuaiBin:  integer('qty_tidak_sesuai_bin').default(0).notNull(),
  nama:               text('nama').notNull(),

  isActive: boolean('is_active').default(true).notNull(),

  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (t) => ({
  uniqStoreBin: unique('store_bins_store_bin_unique').on(t.storeId, t.bin),
  storeIdx: index('store_bins_store_idx').on(t.storeId),
}));

export const cekBinTaskBins = pgTable('cek_bin_task_bins', {
  id:     serial('id').primaryKey(),
  taskId: integer('task_id')
    .references(() => cekBinTasks.id, { onDelete: 'cascade' })
    .notNull(),

  binId: integer('bin_id')
    .references(() => storeBins.id)
    .notNull(),

  // Snapshot of master data, so historical task stays readable even if bin master changes.
  bin:  text('bin').notNull(),
  nama: text('nama').notNull(),

  // These are the checked quantities filled/submitted for that selected bin.
  qtyBc:             integer('qty_bc').default(0).notNull(),
  qtySesuaiBin:      integer('qty_sesuai_bin').default(0).notNull(),
  qtyTidakSesuaiBin: integer('qty_tidak_sesuai_bin').default(0).notNull(),

  notes: text('notes'),

  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (t) => ({
  uniqTaskBin: unique('cek_bin_task_bins_task_bin_unique').on(t.taskId, t.binId),
  taskIdx: index('cek_bin_task_bins_task_idx').on(t.taskId),
}));


// ─────────────────────────────────────────────────────────────────────────────

/**
 * VM Checklist Task  (morning, shared)
 */
export const vmChecklistTasks = pgTable('vm_checklist_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  shoeLaceShoeFillerPriceTagHangtagLabelK3L:
    boolean('shoe_lace_shoe_filler_price_tag_hangtag_label_k3l').default(false).notNull(),

  lastPairAndPigskinHangtag:
    boolean('last_pair_and_pigskin_hangtag').default(false).notNull(),

  popPromoUpdate:
    boolean('pop_promo_update').default(false).notNull(),

  displayTableWallShelvingShowcaseHangbarStackingPedestal:
    boolean('display_table_wall_shelving_showcase_hangbar_stacking_pedestal').default(false).notNull(),

  floorDisplayCleanliness:
    boolean('floor_display_cleanliness').default(false).notNull(),

  vmToolsStorage:
    boolean('vm_tools_storage').default(false).notNull(),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqStoreDate: unique('vm_checklist_tasks_store_date_unique').on(t.storeId, t.date),
}));
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Item Receiving (Dropping) Task — ONE per (store, day), shared by EVERY
 * shift. Transfer orders belong to a store, not a shift; whichever shift
 * opens the page syncs BC, and all shifts then see the same entry list.
 * `shiftId` is provenance only (the shift that first created the row).
 */
export const itemDroppingTasks = pgTable('item_dropping_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  hasDropping: boolean('has_dropping').default(false).notNull(),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  uniqueStoreDate: unique('item_dropping_tasks_store_date_unique')
    .on(table.storeId, table.date),
}));

export const itemDroppingEntries = pgTable('item_dropping_entries', {
  id:             serial('id').primaryKey(),
  taskId:         integer('task_id').references(() => itemDroppingTasks.id, { onDelete: 'cascade' }).notNull(),
  userId:         text('user_id').references(() => users.id).notNull(),
  storeId:        integer('store_id').references(() => stores.id).notNull(),

  // toNumber holds the linked BC Transfer Order no (transferOrderId.toaNo,
  // kept for display/back-compat). quantity/dropTime/droppingPhotos are the
  // legacy manual-entry fields — still populated (quantity = qtyOrdered at
  // sync time, dropTime = now() until confirmed then the confirm time,
  // droppingPhotos mirrors courierSignPhoto as a 1-element array) so any
  // existing reader keeps working; qtyOrdered/qtyCounted/courierSignPhoto
  // below are the source of truth going forward.
  toNumber:       text('to_number').notNull(),
  quantity:       integer('quantity').default(0).notNull(),
  dropTime:       timestamp('drop_time').notNull(),
  droppingPhotos: text('dropping_photos'),
  notes:          text('notes'),

  // BC-driven pipeline linkage (see lib/db/schema/item-transfers.ts).
  transferOrderId:  integer('transfer_order_id').references(() => itemTransferOrders.id),
  qtyOrdered:       integer('qty_ordered'),
  qtyCounted:       integer('qty_counted'),
  courierSignPhoto: text('courier_sign_photo'),
  submittedAt:      timestamp('submitted_at', { mode: 'date' }),
  submittedBy:      text('submitted_by').references(() => users.id),

  createdAt:      timestamp('created_at').defaultNow().notNull(),
  updatedAt:      timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  transferOrderUnique: unique('item_dropping_entries_transfer_order_unique').on(t.transferOrderId),
}));

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Item Return Task — ONE per (store, day), shared by EVERY shift (see
 * itemDroppingTasks above). Records return documents/items to be processed;
 * the list comes from BC, then any shift member confirms each with photo +
 * qty. `shiftId` is provenance only.
 */
export const itemReturnTasks = pgTable('item_return_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  hasReturn: boolean('has_return').default(false).notNull(),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  uniqueStoreDate: unique('item_return_tasks_store_date_unique')
    .on(table.storeId, table.date),
  storeDateIdx: index('item_return_tasks_store_date_idx')
    .on(table.storeId, table.date),
}));

export const itemReturnEntries = pgTable('item_return_entries', {
  id:           serial('id').primaryKey(),
  taskId:       integer('task_id').references(() => itemReturnTasks.id, { onDelete: 'cascade' }).notNull(),
  userId:       text('user_id').references(() => users.id).notNull(),
  storeId:      integer('store_id').references(() => stores.id).notNull(),

  // returnNumber holds the linked BC Transfer Order no (transferOrderId.toaNo,
  // kept for display/back-compat). description/expectedAt/quantity/returnTime/
  // returnPhotos are the legacy manual-entry fields — quantity/returnTime
  // stay populated (quantity = qtyOrdered at sync time, returnTime = now()
  // until confirmed then the confirm time) so any existing reader keeps
  // working; qtyOrdered/qtyCounted/courierSignPhoto below are the source of
  // truth going forward.
  returnNumber: text('return_number').notNull(),
  description:  text('description'),
  expectedAt:   timestamp('expected_at'),
  quantity:     integer('quantity').default(0).notNull(),
  returnTime:   timestamp('return_time').notNull(),
  returnPhotos: text('return_photos'),
  notes:        text('notes'),

  // BC-driven pipeline linkage (see lib/db/schema/item-transfers.ts).
  transferOrderId:  integer('transfer_order_id').references(() => itemTransferOrders.id),
  qtyOrdered:       integer('qty_ordered'),
  qtyCounted:       integer('qty_counted'),
  courierSignPhoto: text('courier_sign_photo'),
  submittedAt:      timestamp('submitted_at', { mode: 'date' }),
  submittedBy:      text('submitted_by').references(() => users.id),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  taskIdx: index('item_return_entries_task_idx').on(table.taskId),
  returnNumberIdx: index('item_return_entries_return_number_idx').on(table.returnNumber),
  transferOrderUnique: unique('item_return_entries_transfer_order_unique').on(table.transferOrderId),
}));

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cek Uang Modal Task (morning, shared)
 *
 * This stores the ready cashier float/opening cash by denomination. Amount is
 * calculated server-side from denominationValue × quantity, so client-side
 * totals cannot corrupt the task.
 */
export const cekUangModalTasks = pgTable('cek_uang_modal_tasks', {
  id:         serial('id').primaryKey(),
  // Null once Ops deleted the day's schedule together with its history — the
  // count stays for Finance, unlinked (same as setoran_tasks.schedule_id).
  scheduleId: integer('schedule_id').references(() => schedules.id),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  /** Total cash counted from all denomination rows. */
  totalAmount: decimal('total_amount', { precision: 12, scale: 2 }).default('0').notNull(),

  /** Daily cashier float cap. Stored for future OPS reports even if the cap changes later. */
  maxAmount: decimal('max_amount', { precision: 12, scale: 2 }).default('500000').notNull(),

  /** maxAmount - totalAmount. Useful for OPS daily/monthly reporting. */
  remainingAmount: decimal('remaining_amount', { precision: 12, scale: 2 }).default('500000').notNull(),

  /**
   * "Uang modal belum penuh" — set when the submitted total is below maxAmount.
   * The task still completes normally; this is just a mark for Ops. Employees
   * are no longer required to stock every denomination.
   */
  isPartial: boolean('is_partial').default(false).notNull(),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  uniqueStoreDateShift: unique('cek_uang_modal_tasks_store_date_shift_unique')
    .on(table.storeId, table.date, table.shiftId),
  storeDateIdx: index('cek_uang_modal_tasks_store_date_idx')
    .on(table.storeId, table.date),
  statusIdx: index('cek_uang_modal_tasks_status_idx').on(table.status),
}));

export const cekUangModalDenominations = pgTable('cek_uang_modal_denominations', {
  id:                serial('id').primaryKey(),
  taskId:            integer('task_id').references(() => cekUangModalTasks.id, { onDelete: 'cascade' }).notNull(),
  userId:            text('user_id').references(() => users.id).notNull(),
  storeId:           integer('store_id').references(() => stores.id).notNull(),
  denominationValue: integer('denomination_value').notNull(),
  quantity:          integer('quantity').default(0).notNull(),
  amount:            decimal('amount', { precision: 12, scale: 2 }).default('0').notNull(),
  notes:             text('notes'),
  createdAt:         timestamp('created_at').defaultNow().notNull(),
  updatedAt:         timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  uniqueTaskDenomination: unique('cek_uang_modal_task_denomination_unique')
    .on(table.taskId, table.denominationValue),
  taskIdx: index('cek_uang_modal_denominations_task_idx').on(table.taskId),
}));

/**
 * Marketing Check Task  (morning)
 */
export const marketingCheckTasks = pgTable('marketing_check_tasks', {
  id: serial('id').primaryKey(),

  scheduleId: integer('schedule_id')
    .notNull()
    .references(() => schedules.id, { onDelete: 'cascade' }),

  userId: text('user_id')
    .notNull()
    .references(() => users.id),

  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id),

  shiftId: integer('shift_id')
    .notNull()
    .references(() => shifts.id),

  date: timestamp('date', { mode: 'date' }).notNull(),

  promoName: boolean('promo_name').default(false).notNull(),
  promoPeriod: boolean('promo_period').default(false).notNull(),
  promoMechanism: boolean('promo_mechanism').default(false).notNull(),
  randomShoeItems: boolean('random_shoe_items').default(false).notNull(),
  randomNonShoeItems: boolean('random_non_shoe_items').default(false).notNull(),
  sellTag: boolean('sell_tag').default(false).notNull(),

  // Employee's answer to "ada marketing / promo baru hari ini?": true = do the
  // checklist above, false = submit without it, null = not answered yet.
  hasMarketingCheck: boolean('has_marketing_check'),

  promoNameBy: text('promo_name_by').references(() => users.id),
  promoNameAt: timestamp('promo_name_at'),

  promoPeriodBy: text('promo_period_by').references(() => users.id),
  promoPeriodAt: timestamp('promo_period_at'),

  promoMechanismBy: text('promo_mechanism_by').references(() => users.id),
  promoMechanismAt: timestamp('promo_mechanism_at'),

  randomShoeItemsBy: text('random_shoe_items_by').references(() => users.id),
  randomShoeItemsAt: timestamp('random_shoe_items_at'),

  randomNonShoeItemsBy: text('random_non_shoe_items_by').references(() => users.id),
  randomNonShoeItemsAt: timestamp('random_non_shoe_items_at'),

  sellTagBy: text('sell_tag_by').references(() => users.id),
  sellTagAt: timestamp('sell_tag_at'),

  notesBy: text('notes_by').references(() => users.id),
  notesAt: timestamp('notes_at'),

  completedBy: text('completed_by').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status: taskStatusEnum('status').default('not_started').notNull(),

  notes: text('notes'),

  completedAt: timestamp('completed_at', { mode: 'date' }),
  verifiedBy: text('verified_by').references(() => users.id),
  verifiedAt: timestamp('verified_at', { mode: 'date' }),

  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (t) => ({
  uniqueSchedule: unique('marketing_check_tasks_schedule_id_unique').on(t.scheduleId),
  uniqueStoreDateShift: unique('marketing_check_tasks_store_date_shift_unique').on(
    t.storeId,
    t.date,
    t.shiftId,
  ),
}));

// ─────────────────────────────────────────────────────────────────────────────
// EVENING TASKS  — discrepancy-capable
// ─────────────────────────────────────────────────────────────────────────────

export const briefingTasks = pgTable('briefing_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  parentTaskId: integer('parent_task_id'),

  done:       boolean('done').default(false).notNull(),
  isBalanced: boolean('is_balanced'),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  uniqueStoreDateShift: unique('briefing_tasks_store_date_shift_unique')
    .on(table.storeId, table.date, table.shiftId),
}));

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Serah Terima — a shared, rolling handover board per store.
 *
 * Unlike the other shift-scoped tasks, this is intentionally NOT reset
 * daily and NOT restricted to a single shift: any shift can add an entry at
 * any time, and morning/evening/full_day all see the exact same list for
 * their store. An entry stays in the active list (isCompleted = false)
 * until any shift member marks it complete — there is no "next shift"
 * targeting or chain.
 */
export const serahTerimaEntries = pgTable('serah_terima_entries', {
  id:      serial('id').primaryKey(),
  storeId: integer('store_id').references(() => stores.id).notNull(),

  message: text('message').notNull(),

  createdByUserId:     text('created_by_user_id').references(() => users.id).notNull(),
  // Provenance only — the board is per store, not per schedule. `set null` so
  // re-importing a monthly schedule (which drops future `schedules` rows)
  // never chokes on a handover note that referenced one of them.
  createdByScheduleId: integer('created_by_schedule_id').references(() => schedules.id, { onDelete: 'set null' }),
  createdByShiftId:    integer('created_by_shift_id').references(() => shifts.id).notNull(),
  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  isCompleted:           boolean('is_completed').default(false).notNull(),
  completedByUserId:     text('completed_by_user_id').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id, { onDelete: 'set null' }),
  completedByShiftId:    integer('completed_by_shift_id').references(() => shifts.id),
  completedAt: timestamp('completed_at'),

  // On Hold keeps the item in the active list (isCompleted stays false) but
  // flags it as blocked, with a follow-up reason anyone on shift can read.
  // `note` also carries an optional reason when the item is marked Done.
  isOnHold: boolean('is_on_hold').default(false).notNull(),
  note:     text('note'),
  // Optional proof photo attached when resolving (Done or On Hold) — same
  // camera-only capture pattern as other task photos in the app.
  photoUrl: text('photo_url'),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  storeIdx: index('serah_terima_entries_store_idx').on(table.storeId),
  storeCompletedIdx: index('serah_terima_entries_store_completed_idx')
    .on(table.storeId, table.isCompleted),
}));

/**
 * Serah Terima Task — the per-SHIFT, per-DAY "we did our handover this shift"
 * confirmation, so serah terima has a real completed state on the task list
 * (the `serah_terima_entries` board above stays a shared rolling list).
 *
 * One row per (store, shift, date), shared by everyone on that shift — same
 * shape/lifecycle as briefing_tasks. Once `status = 'completed'`, that shift
 * can no longer add/complete/remove board items for that day; a fresh row the
 * next day reopens management.
 */
export const serahTerimaTasks = pgTable('serah_terima_tasks', {
  id:         serial('id').primaryKey(),
  // Row is keyed by (store, shift, date); scheduleId is only "who touched it
  // first" — `set null` so a schedule re-import can drop that row cleanly.
  scheduleId: integer('schedule_id').references(() => schedules.id, { onDelete: 'set null' }),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  completedBy:           text('completed_by').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id, { onDelete: 'set null' }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  uniqueStoreDateShift: unique('serah_terima_tasks_store_date_shift_unique')
    .on(table.storeId, table.date, table.shiftId),
}));

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Store Closing Task (evening / full_day, shared)
 *
 * Replaces these removed task tables:
 *   • edc_reconciliation_tasks
 *   • eod_z_report_tasks
 *   • open_statement_tasks
 *
 * Sections:
 *   1. EOD Z-Report photo evidence
 *   2. EDC Settlement checklist
 *   3. EDC Summary — money per bank × payment method + OP/ME/VOUCHER, and the
 *      Indodana dashboard photo (store_closing_edc_entries below)
 *   4. Open Statement decision: post statement / on hold
 *
 * On Hold:
 *   • status stays "pending"
 *   • isOnHold = true
 *   • holdIssueId links to the issue generated automatically
 *   • future store_closing_tasks still generate per day
 *   • when the issue is resolved, utils reopen this row as in_progress
 */
export const storeClosingTasks = pgTable('store_closing_tasks', {
  id:         serial('id').primaryKey(),
  // Null once Ops deleted the day's schedule together with its history — the
  // Z-report / EDC record stays for Finance, unlinked.
  scheduleId: integer('schedule_id').references(() => schedules.id),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  // 1. EOD Z-Report checklist
  eodZReportDone: boolean('eod_z_report_done').default(false).notNull(),
  eodZReportBy:   text('eod_z_report_by').references(() => users.id),
  eodZReportAt:   timestamp('eod_z_report_at'),

  // 2. Required evidence photo
  // Employee uploads one image showing the Z-Report and EDC settlement together.
  // Column name kept for back-compat; user-facing label is "Foto Z-Report & EDC Settlement".
  eodEdcSettlementPhoto:   text('eod_edc_settlement_photo'),
  eodEdcSettlementPhotoBy: text('eod_edc_settlement_photo_by').references(() => users.id),
  eodEdcSettlementPhotoAt: timestamp('eod_edc_settlement_photo_at'),

  // 2b. Required evidence photo — storefront locked (rolling door / pintu terkunci).
  storefrontLockedPhoto:   text('storefront_locked_photo'),
  storefrontLockedPhotoBy: text('storefront_locked_photo_by').references(() => users.id),
  storefrontLockedPhotoAt: timestamp('storefront_locked_photo_at'),

  // 3. EDC Settlement
  edcSettlementDone:  boolean('edc_settlement_done').default(false).notNull(),
  edcSettlementNotes: text('edc_settlement_notes'),
  edcSettlementBy:    text('edc_settlement_by').references(() => users.id),
  edcSettlementAt:    timestamp('edc_settlement_at'),

  // 4. EDC Summary — money per bank × payment method (store_closing_edc_entries,
  // lib/store-closing-edc.ts) plus the two single values below. `edcSummaryDone`
  // is the old checklist tick: submit sets it once the summary is complete, and
  // closings made before the money format keep it as their only EDC summary
  // record. `edcSummaryBy/At` = who/when last touched any of the figures.
  edcSummaryDone:  boolean('edc_summary_done').default(false).notNull(),
  edcSummaryNotes: text('edc_summary_notes'),
  edcSummaryBy:    text('edc_summary_by').references(() => users.id),
  edcSummaryAt:    timestamp('edc_summary_at'),

  /** OP/ME/VOUCHER — the one EDC-summary amount that is not a bank. NULL = not filled in. */
  opMeVoucherAmount: decimal('op_me_voucher_amount', { precision: 14, scale: 2 }),

  /**
   * Cash sales of the day, typed at closing. NULL = not filled in. The NEXT
   * morning's Setoran fills "Jumlah Sales Cash" from it (the employee checks it
   * and adds the photo) — see getSalesCashFromClosing in lib/db/utils/setoran.ts.
   */
  salesCashAmount: decimal('sales_cash_amount', { precision: 14, scale: 2 }),

  /** Photo of the Indodana dashboard — required once Indodana has an amount. */
  indodanaDashboardPhoto:   text('indodana_dashboard_photo'),
  indodanaDashboardPhotoAt: timestamp('indodana_dashboard_photo_at'),

  /**
   * Special Order money of the day (lib/store-closing-special-order.ts). NULL = blank.
   * Optional; once above Rp 0 the receipt photos below are a must.
   */
  specialOrderAmount: decimal('special_order_amount', { precision: 14, scale: 2 }),
  /** Special Order receipt photos — JSON array of URLs (up to SPECIAL_ORDER_PHOTO_MAX). */
  specialOrderPhotos:   text('special_order_photos'),
  specialOrderBy:       text('special_order_by').references(() => users.id),
  specialOrderAt:       timestamp('special_order_at'),

  // 5. Open Statement
  openStatementDecision:   text('open_statement_decision').$type<'post_statement' | 'on_hold' | null>(),
  openStatementHoldReason: text('open_statement_hold_reason'),
  /** The On Hold category the employee picked (IT list, store_closing_hold_categories). */
  openStatementHoldCategoryId: integer('open_statement_hold_category_id')
    .references(() => storeClosingHoldCategories.id, { onDelete: 'set null' }),
  /** Its name when the closing was submitted — survives a rename / delete of the category. */
  openStatementHoldCategory: text('open_statement_hold_category'),
  openStatementBy:         text('open_statement_by').references(() => users.id),
  openStatementAt:         timestamp('open_statement_at'),

  // Hold / issue workflow
  isOnHold:    boolean('is_on_hold').default(false).notNull(),
  holdIssueId: integer('hold_issue_id').references(() => issues.id),
  heldBy:      text('held_by').references(() => users.id),
  heldAt:      timestamp('held_at'),

  holdResolvedAt: timestamp('hold_resolved_at'),
  reopenedAt:     timestamp('reopened_at'),

  completedBy:           text('completed_by').references(() => users.id),
  completedByScheduleId: integer('completed_by_schedule_id').references(() => schedules.id),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqueStoreDate: unique('store_closing_tasks_store_date_unique').on(t.storeId, t.date),
  storeDateIdx:    index('store_closing_tasks_store_date_idx').on(t.storeId, t.date),
  holdIssueIdx:    index('store_closing_tasks_hold_issue_idx').on(t.holdIssueId),
  statusIdx:       index('store_closing_tasks_status_idx').on(t.status),
}));

/**
 * One cell of a Store Closing's EDC summary: the day's amount for a bank and a
 * payment method (BCA · QRIS, Mandiri · Debit, …). A cell the store left blank has
 * no row. Which banks/methods exist is decided in lib/store-closing-edc.ts, so
 * adding one needs no migration. Rows go with their task (cascade).
 */
export const storeClosingEdcEntries = pgTable('store_closing_edc_entries', {
  id:        serial('id').primaryKey(),
  taskId:    integer('task_id').references(() => storeClosingTasks.id, { onDelete: 'cascade' }).notNull(),
  bank:      text('bank').notNull(),
  method:    text('method').notNull(),
  amount:    decimal('amount', { precision: 14, scale: 2 }).default('0').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (t) => ({
  uniqueCell: unique('store_closing_edc_entries_cell_unique').on(t.taskId, t.bank, t.method),
}));

/**
 * Finance / IT corrections of a Store Closing's money figures
 * (lib/db/utils/store-closing-correction.ts, rules in lib/store-closing-correction.ts).
 * The closing itself (store_closing_tasks + store_closing_edc_entries) is
 * overwritten in place, so reports read the corrected numbers; this table is the
 * only record of what the store typed. One row per correction: the figures
 * before and after, the reason, optional proof files (Berita Acara, …) and who
 * made it, as which role.
 */
export interface StoreClosingSnapshotJson {
  /** Filled cells only, as in store_closing_edc_entries. */
  entries: { bank: string; method: string; amount: number }[];
  /** OP/ME/VOUCHER; null = not filled in. */
  opMeVoucher: number | null;
  /** Sales Cash; null = not filled in. */
  salesCash: number | null;
}

export interface StoreClosingCorrectionAttachmentJson {
  url: string;
  /** File name as uploaded (shown only). */
  name: string;
  kind: 'image' | 'pdf';
}

export const storeClosingCorrections = pgTable('store_closing_corrections', {
  id: serial('id').primaryKey(),

  taskId: integer('task_id').references(() => storeClosingTasks.id, { onDelete: 'cascade' }).notNull(),
  storeId: integer('store_id').references(() => stores.id).notNull(),
  /** Day bucket of the corrected closing (copy of store_closing_tasks.date). */
  date: timestamp('date').notNull(),

  reason: text('reason').notNull(),
  before: jsonb('before').$type<StoreClosingSnapshotJson>().notNull(),
  after: jsonb('after').$type<StoreClosingSnapshotJson>().notNull(),
  attachments: jsonb('attachments').$type<StoreClosingCorrectionAttachmentJson[]>().default([]).notNull(),

  correctedBy: text('corrected_by').references(() => users.id).notNull(),
  /** The role the correction was made as. */
  correctedRole: text('corrected_role').$type<'finance' | 'it'>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  storeIdx: index('store_closing_corrections_store_idx').on(t.storeId, t.createdAt),
  taskIdx: index('store_closing_corrections_task_idx').on(t.taskId),
}));

export type StoreClosingCorrection = typeof storeClosingCorrections.$inferSelect;

// ─────────────────────────────────────────────────────────────────────────────
// BOTH SHIFTS — PERSONAL TASKS
// ─────────────────────────────────────────────────────────────────────────────

export const groomingTasks = pgTable('grooming_tasks', {
  id:         serial('id').primaryKey(),
  scheduleId: integer('schedule_id').references(() => schedules.id).notNull().unique(),
  userId:     text('user_id').references(() => users.id).notNull(),
  storeId:    integer('store_id').references(() => stores.id).notNull(),
  shiftId:    integer('shift_id').references(() => shifts.id).notNull(),
  date:       timestamp('date').notNull(),

  uniformActive:   boolean('uniform_active').default(true).notNull(),
  hairActive:      boolean('hair_active').default(true).notNull(),
  smellActive:     boolean('smell_active').default(true).notNull(),
  makeUpActive:    boolean('make_up_active').default(true).notNull(),
  shoeActive:      boolean('shoe_active').default(true).notNull(),
  nameTagActive:   boolean('name_tag_active').default(true).notNull(),

  uniformChecked:  boolean('uniform_checked'),
  hairChecked:     boolean('hair_checked'),
  smellChecked:    boolean('smell_checked'),
  makeUpChecked:   boolean('make_up_checked'),
  shoeChecked:     boolean('shoe_checked'),
  nameTagChecked:  boolean('name_tag_checked'),

  selfiePhotos: text('selfie_photos'),

  submittedLat: decimal('submitted_lat', { precision: 10, scale: 7 }),
  submittedLng: decimal('submitted_lng', { precision: 10, scale: 7 }),

  status:      taskStatusEnum('status').default('not_started').notNull(),
  notes:       text('notes'),
  completedAt: timestamp('completed_at'),
  verifiedBy:  text('verified_by').references(() => users.id),
  verifiedAt:  timestamp('verified_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().notNull(),
});

// ─── Inferred types ───────────────────────────────────────────────────────────

export type StoreOpeningTask      = typeof storeOpeningTasks.$inferSelect;
export type NewStoreOpeningTask   = typeof storeOpeningTasks.$inferInsert;

export type SetoranTask           = typeof setoranTasks.$inferSelect;
export type NewSetoranTask        = typeof setoranTasks.$inferInsert;
export type SetoranMoneyStorage = typeof setoranMoneyStorage.$inferSelect;
export type NewSetoranMoneyStorage = typeof setoranMoneyStorage.$inferInsert;

export type CekBinTask            = typeof cekBinTasks.$inferSelect;
export type NewCekBinTask         = typeof cekBinTasks.$inferInsert;
export type StoreBin              = typeof storeBins.$inferSelect;
export type NewStoreBin           = typeof storeBins.$inferInsert;
export type CekBinTaskBin         = typeof cekBinTaskBins.$inferSelect;
export type NewCekBinTaskBin      = typeof cekBinTaskBins.$inferInsert;

// VM types
export type VmChecklistTask       = typeof vmChecklistTasks.$inferSelect;
export type NewVmChecklistTask    = typeof vmChecklistTasks.$inferInsert;
export type VMChecklistTask       = VmChecklistTask;
export type NewVMChecklistTask    = NewVmChecklistTask;

export type ItemDroppingTask      = typeof itemDroppingTasks.$inferSelect;
export type NewItemDroppingTask   = typeof itemDroppingTasks.$inferInsert;
export type ItemDroppingEntry     = typeof itemDroppingEntries.$inferSelect;
export type NewItemDroppingEntry  = typeof itemDroppingEntries.$inferInsert;

export type ItemReturnTask        = typeof itemReturnTasks.$inferSelect;
export type NewItemReturnTask     = typeof itemReturnTasks.$inferInsert;
export type ItemReturnEntry       = typeof itemReturnEntries.$inferSelect;
export type NewItemReturnEntry    = typeof itemReturnEntries.$inferInsert;

export type CekUangModalTask       = typeof cekUangModalTasks.$inferSelect;
export type NewCekUangModalTask    = typeof cekUangModalTasks.$inferInsert;
export type CekUangModalDenomination    = typeof cekUangModalDenominations.$inferSelect;
export type NewCekUangModalDenomination = typeof cekUangModalDenominations.$inferInsert;

export type BriefingTask          = typeof briefingTasks.$inferSelect;
export type NewBriefingTask       = typeof briefingTasks.$inferInsert;
export type SerahTerimaEntry      = typeof serahTerimaEntries.$inferSelect;
export type NewSerahTerimaEntry   = typeof serahTerimaEntries.$inferInsert;
export type SerahTerimaTask       = typeof serahTerimaTasks.$inferSelect;
export type NewSerahTerimaTask    = typeof serahTerimaTasks.$inferInsert;
export type StoreClosingTask      = typeof storeClosingTasks.$inferSelect;
export type NewStoreClosingTask   = typeof storeClosingTasks.$inferInsert;
export type StoreClosingEdcEntry  = typeof storeClosingEdcEntries.$inferSelect;
export type NewStoreClosingEdcEntry = typeof storeClosingEdcEntries.$inferInsert;
export type GroomingTask          = typeof groomingTasks.$inferSelect;
export type NewGroomingTask       = typeof groomingTasks.$inferInsert;
export type MarketingCheckTask    = typeof marketingCheckTasks.$inferSelect;
export type NewMarketingCheckTask = typeof marketingCheckTasks.$inferInsert;
export type StoreFrontTask        = typeof storeFrontTasks.$inferSelect;
export type NewStoreFrontTask     = typeof storeFrontTasks.$inferInsert;
