// scripts/test-audit-stock-opname.ts
// Pure-logic checks for the Audit Stock Opname rules (lib/audit-stock-opname.ts), the Super Reward
// (lib/audit-super-reward.ts) and the store-day Cek Bin detail behind the bin-result modal (lib/bin-check-detail.ts)
// — no DB, no BC.
//   npm run test:audit-so
//
// Rows are shaped like real BC answers (ppBinContentCheckHeaders + ppBinContentCheckLines, UAT FF001 2026-11-10):
// statuses "Matched", "_x0020_", "Not_x0020_Scanned", "Misplaced", "Qty_x0020_Lower/Higher_x0020_Than_x0020_Bin".

import assert from 'node:assert/strict';
import { binDayLines, binDetailTotals, buildBinDetail, detailSku, lineHighlights } from '../lib/bin-check-detail';
import {
  brandOfStore,
  cleanFindings,
  defaultStoreTitle,
  diffSide,
  idNumber,
  linePrice,
  locationOfStore,
  shortDateId,
  soTotals,
  suggestFromBc,
  summarizeSoLines,
  titleCase,
  toValue,
  totalHargaText,
  type SoBcSnapshot,
} from '../lib/audit-stock-opname';
import {
  DURATION_LABEL,
  INCENTIVE_LABEL,
  addMonthsDay,
  autoDuration,
  autoReward,
  cleanRewardRows,
  newRewardRow,
  resolveReward,
  rewardRoleLabels,
  rewardTitle,
  sheetDate,
  sortRewardRows,
  summarizeReward,
} from '../lib/audit-super-reward';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const line = (bin: string, item: string, variant: string, scan: number, inBin: number, status: string, extra: Record<string, unknown> = {}) => ({
  date: '2026-11-10',
  location: 'FF001',
  binCode: bin,
  itemNo: item,
  variantCode: variant,
  unitOfMeasureCode: 'PCS',
  actualBinCodes: bin,
  scanQuantity: scan,
  binQuantity: inBin,
  binContentCheckStatus: status,
  ...extra,
});

const header = (bin: string, date: string, location: string, checked: boolean, lines: unknown[]) => ({
  date,
  location,
  binCode: bin,
  checked,
  ppBinContentCheckLines: lines,
});

// ─── Stock Opname ────────────────────────────────────────────────────────────

console.log('Stock Opname');

const SO_HEADERS = [
  header('B1', '2026-11-10', 'FF001', true, [
    line('B1', 'SPE1', 'M', 2, 2, 'Matched'),
    line('B1', 'SPE2', 'L', 0, 3, 'Not_x0020_Scanned'),
    line('B1', 'SPE3', 'S', 1, 0, 'Misplaced'), // belongs in B2
  ]),
  header('B2', '2026-11-10', 'FF001', true, [
    line('B2', 'SPE3', 'S', 0, 1, 'Not_x0020_Scanned'), // the misplaced one: per SKU it nets to 0
    line('B2', 'SPE4', '', 5, 4, 'Qty_x0020_Higher_x0020_Than_x0020_Bin'),
  ]),
  header('B3', '2026-11-10', 'FF001', true, [line('B3', 'SPE5', '', 1, 1, '_x0020_')]),
  header('B4', '2026-11-10', 'FF001', false, []),
  header('B5', '2026-11-10', 'FO001', true, [line('B5', 'X', '', 9, 0, 'Misplaced')]), // other store → ignored
];

check('SO lines: bins, quantities, per-SKU plus / minus (a misplaced item nets out)', () => {
  const s = summarizeSoLines(SO_HEADERS, 'FF001', '2026-11-10');
  assert.equal(s.checkedBins, 3);
  assert.equal(s.uncheckedBins, 1);
  assert.equal(s.lines, 6);
  assert.equal(s.correctLines, 2);
  assert.equal(s.wrongLines, 4);
  assert.equal(s.binQty, 11);
  assert.equal(s.scanQty, 9);
  assert.equal(s.plusQty, 1); // SPE4 +1
  assert.equal(s.minusQty, 3); // SPE2 −3 (SPE3 nets to 0)
  assert.equal(s.diffSkus, 2);
  assert.equal(s.binsMatch, 1); // B3
  assert.equal(s.binsMismatch, 2);
  assert.equal(s.plusValue, null); // BC sends no price yet
  assert.equal(s.priceField, null);
});

check('SO lines: a price on the line (when BC adds it) values the differences', () => {
  const priced = SO_HEADERS.map((h) => ({
    ...h,
    ppBinContentCheckLines: h.ppBinContentCheckLines.map((l) => {
      const row = l as Record<string, unknown>;
      return { ...row, unitPrice: row.itemNo === 'SPE2' ? 150_000 : 99_000 };
    }),
  }));
  const s = summarizeSoLines(priced, 'FF001', '2026-11-10');
  assert.equal(s.priceField, 'unitPrice');
  assert.equal(s.pricedDiffSkus, 2);
  assert.equal(s.plusValue, 99_000);
  assert.equal(s.minusValue, 450_000);
  assert.deepEqual(linePrice({ price: '12000' }), { field: 'price', price: 12000 });
  assert.equal(linePrice({ unitPrice: 0 }), null);
});

check('suggestion: SOH = Σ bin qty, scan = Σ scan, total bins = max(bins with stock, scanned)', () => {
  const base = summarizeSoLines(SO_HEADERS, 'FF001', '2026-11-10');
  const snap: SoBcSnapshot = { ...base, state: 'ok', fetchedAt: null, storeBinsState: 'ok', storeBins: 318, storeQty: 12989, salesQty: 17 };
  const s = suggestFromBc(snap);
  assert.deepEqual(
    [s.sohBc, s.scanQty, s.shoppingBagQty, s.transSalesQty, s.binsTotal, s.binsMatch, s.binsMismatch],
    [11, 9, 0, 17, 318, 1, 2],
  );
  assert.equal(suggestFromBc({ ...snap, storeBins: null }).binsTotal, 3);
  assert.equal(suggestFromBc(null).sohBc, 0);
});

check('totals follow the BA sheet: TOTAL = SUM, SELISIH = G14 − E14, Rp = H19 + H20', () => {
  // The sample BA (FS020, 16 Sep 2026): SOH 6.227 vs 4.783 + 1.427 + 17 → selisih 0.
  const t = soTotals({ sohBc: 6227, scanQty: 4783, shoppingBagQty: 1427, transSalesQty: 17, valuePlus: null, valueMinus: null });
  assert.deepEqual([t.bcTotal, t.scanTotal, t.qtyDiff, t.valueTotal], [6227, 6227, 0, null]);
  const u = soTotals({ sohBc: 100, scanQty: 95, shoppingBagQty: 0, transSalesQty: 2, valuePlus: 50_000, valueMinus: 300_000 });
  assert.deepEqual([u.qtyDiff, u.valuePlus, u.valueMinus, u.valueTotal], [-3, 50_000, -300_000, -250_000]);
  assert.equal(totalHargaText(null), 'Total Harga Selisih Barang Plus / Minus = -');
  assert.equal(totalHargaText(-250_000), 'Total Harga Selisih Barang Plus / Minus = -Rp 250.000');
  assert.equal(diffSide(-3), 'minus');
  assert.equal(diffSide(0), null);
});

check('store texts: brand from the code, location + title from the name', () => {
  assert.equal(brandOfStore('FS020'), 'FS');
  assert.equal(brandOfStore('OD002'), 'OD');
  assert.equal(brandOfStore('DUMMY-001'), '');
  assert.equal(locationOfStore('Fisik Sport - Plaza Medan Fair'), 'PLAZA MEDAN FAIR');
  assert.equal(locationOfStore('Factory Outlet-Daan Mogot'), 'DAAN MOGOT');
  assert.equal(defaultStoreTitle('Fisik Sport - Plaza Medan Fair'), 'FISIK SPORT PLAZA MEDAN FAIR');
  assert.equal(titleCase('FISIK PLAZA MEDAN FAIR'), 'Fisik Plaza Medan Fair');
  assert.equal(titleCase('MEDAN'), 'Medan');
});

check('input clean-up + paper formats', () => {
  assert.equal(toValue(''), null);
  assert.equal(toValue('1250000'), 1_250_000);
  assert.equal(toValue(-5), null);
  assert.deepEqual(cleanFindings(['  a  b ', '', 7, 'c']), ['a b', 'c']);
  assert.equal(idNumber(6227), '6.227');
  assert.equal(shortDateId('2026-09-16'), '16 Sept 2026');
});

// ─── Super Reward ────────────────────────────────────────────────────────────

console.log('\nSuper Reward');

const person = (userId: string | null, name: string, type: 'pic_1' | 'pic_2' | 'sa' | null) => ({ userId, nik: `N-${name}`, name, type });

check('the five rows of the sample sheet (FS020, SO 16 Sep 2026) come out as the sheet has them', () => {
  const so = '2026-09-16';
  const rows = [
    { ...newRewardRow(person('u1', 'Sari', 'pic_1'), so), joinDate: '2026-01-01' },
    { ...newRewardRow(person('u2', 'Shalsa', 'pic_2'), so), joinDate: '2024-12-31', soDates: ['2025-10-08', so, null] },
    { ...newRewardRow(person('u3', 'Gilang', 'sa'), so), joinDate: '2025-11-21' },
    { ...newRewardRow(person('u4', 'Rizki', 'sa'), so), joinDate: '2025-12-09' },
    { ...newRewardRow(person('u5', 'Laura', 'sa'), so), joinDate: '2026-09-01' },
  ];
  const got = rows.map((r) => {
    const x = resolveReward(r, so);
    return [x.duration && DURATION_LABEL[x.duration], x.soCount, x.incentive && INCENTIVE_LABEL[x.incentive], x.reward];
  });
  assert.deepEqual(got, [
    ['> 3 BULAN', 1, 'Dapat Regular Reward', 'voucher_300'],
    ['> 3 BULAN', 2, 'Dapat Regular Reward', 'voucher_500'],
    ['> 3 BULAN', 1, 'Dapat Regular Reward', 'voucher_300'],
    ['> 3 BULAN', 1, 'Dapat Regular Reward', 'voucher_300'],
    ['< 3 BULAN', 1, 'Tidak Dapat Regular Reward', 'none'],
  ]);
  assert.deepEqual(rewardRoleLabels(rows), ['PIC 1', 'PIC 2', 'SA 1', 'SA 2', 'SA 3']);
  const s = summarizeReward(rows, so);
  assert.deepEqual([s.employees, s.dapat, s.tidak, s.open, s.voucher, s.cash], [5, 4, 1, 0, 1_400_000, 0]);
});

check('rules: 3 calendar months (month-end clamped), tiers by Jumlah SO, overrides feed the next rule', () => {
  assert.equal(addMonthsDay('2025-11-30', 3), '2026-02-28');
  assert.equal(addMonthsDay('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsDay('2025-12-15', 3), '2026-03-15');
  assert.equal(autoDuration('2026-06-16', '2026-09-16'), 'over');
  assert.equal(autoDuration('2026-06-17', '2026-09-16'), 'under');
  assert.equal(autoDuration(null, '2026-09-16'), null);
  assert.equal(autoReward('dapat', 3), 'cash_500');
  assert.equal(autoReward('dapat', 0), 'none');
  assert.equal(autoReward(null, 2), null);
  const base = { ...newRewardRow(person('u', 'X', 'sa'), '2026-09-16'), joinDate: '2026-09-01' };
  // No Tgl Masuk → nothing decided.
  const open = resolveReward({ ...base, joinDate: null }, '2026-09-16');
  assert.deepEqual([open.duration, open.incentive, open.reward], [null, null, null]);
  // Ket Durasi picked by hand → Keterangan and the reward follow it.
  const forced = resolveReward({ ...base, duration: 'over', soCount: 3 }, '2026-09-16');
  assert.deepEqual([forced.incentive, forced.reward, forced.durationAuto, forced.soCountAuto, forced.rewardAuto], ['dapat', 'cash_500', false, false, true]);
  // A reward picked by hand wins.
  assert.equal(resolveReward({ ...base, reward: 'voucher_500' }, '2026-09-16').reward, 'voucher_500');
});

check('a new row carries Tgl Masuk + earlier SO dates from the last Super Reward (last three, oldest first)', () => {
  const p = person('u2', 'Shalsa', 'pic_2');
  const fresh = newRewardRow(p, '2026-09-16');
  assert.deepEqual([fresh.joinDate, fresh.soDates], [null, ['2026-09-16', null, null]]);
  const prev = { ...newRewardRow(p, '2025-10-08'), joinDate: '2024-12-31' };
  const next = newRewardRow(p, '2026-09-16', prev);
  assert.deepEqual([next.joinDate, next.soDates], ['2024-12-31', ['2025-10-08', '2026-09-16', null]]);
  const full = newRewardRow(p, '2027-03-01', { ...prev, soDates: ['2025-10-08', '2026-03-01', '2026-09-16'] });
  assert.deepEqual(full.soDates, ['2026-03-01', '2026-09-16', '2027-03-01']);
});

check('sort (PIC 1 → PIC 2 → SA → none), clean-up and paper dates', () => {
  const sorted = sortRewardRows([person('a', 'A', 'sa'), person('b', 'B', null), person('c', 'C', 'pic_2'), person('d', 'D', 'sa'), person('e', 'E', 'pic_1')]);
  assert.deepEqual(sorted.map((r) => r.userId), ['e', 'c', 'a', 'd', 'b']);
  const cleaned = cleanRewardRows([
    { userId: 'u1', nik: ' a1 ', name: '  Sari  Intan ', type: 'pic_1', joinDate: '2026-01-01', soDates: ['2026-09-16', 'bad'], soCount: '12', reward: 'gold' },
    { userId: 'u1', name: 'Duplicate' },
    { userId: null, name: '' },
    'junk',
  ]);
  assert.equal(cleaned.length, 1);
  assert.deepEqual(
    [cleaned[0].nik, cleaned[0].name, cleaned[0].soDates, cleaned[0].soCount, cleaned[0].reward, cleaned[0].duration],
    ['A1', 'Sari Intan', ['2026-09-16', null, null], 9, null, null],
  );
  assert.equal(sheetDate('2026-01-01'), '1-Jan-26');
  assert.equal(sheetDate('2026-09-16'), '16-Sep-26');
  assert.equal(sheetDate(null), '');
  assert.equal(rewardTitle('FS020', 'FISIK SPORT  PLAZA MEDAN FAIR'), 'LAMPIRAN REGULAR REWARD STOCK OPNAME FS020 FISIK SPORT PLAZA MEDAN FAIR');
});

console.log('\nCek Bin detail');

check('bin detail: every line kept, verdict per line, extra fields become columns', () => {
  const headers = [
    {
      date: '2026-11-10T00:00:00Z', location: 'FF001', binCode: 'A-01', checked: true,
      ppBinContentCheckLines: [
        { binCode: 'A-01', itemNo: 'SPE1', variantCode: 'M', unitOfMeasureCode: 'PCS', actualBinCodes: 'A-01', scanQuantity: 2, binQuantity: 2, binContentCheckStatus: '_x0020_', unitPrice: 150000 },
        { binCode: 'A-01', itemNo: 'SPE2', variantCode: '', unitOfMeasureCode: 'PCS', actualBinCodes: 'B-02|B-03', scanQuantity: 1, binQuantity: 0, binContentCheckStatus: 'Misplaced', unitPrice: 99000 },
      ],
    },
    { date: '2026-11-10T00:00:00Z', location: 'FF001', binCode: 'Z-99', checked: false, ppBinContentCheckLines: [{ itemNo: 'SPE3', scanQuantity: 0, binQuantity: 4, binContentCheckStatus: 'Not Scanned' }] },
  ];
  const d = buildBinDetail(headers);
  assert.equal(d.lines.length, 3);
  assert.deepEqual(d.extraColumns, ['unitPrice']);
  assert.equal(d.lines[0].wrong, false);
  assert.equal(d.lines[1].wrong, true);
  assert.equal(d.lines[1].actualBinCodes, 'B-02|B-03');
  assert.equal(d.lines[0].extra.unitPrice, 150000);
  assert.equal(detailSku(d.lines[0]), 'SPE1-M');
  assert.equal(detailSku(d.lines[1]), 'SPE2');
  const t = binDetailTotals(d);
  assert.deepEqual([t.bins, t.unscannedBins, t.correctBins, t.wrongBins, t.accuracy], [1, 1, 0, 1, 0], 'A-01 has a wrong item -> a wrong bin');
  assert.deepEqual([t.lines, t.correctLines, t.wrongLines], [2, 1, 1]);
  assert.deepEqual(t.reasons, [{ reason: 'misplaced', count: 1 }]);
  assert.deepEqual(lineHighlights(d.lines[1]), { scanQuantity: true, actualBinCodes: true }, 'misplaced: scan differs and it belongs elsewhere');
  assert.deepEqual(lineHighlights(d.lines[0]), { scanQuantity: false, actualBinCodes: false }, 'a right line marks nothing');
});

check('one bin of a day (the bin modal): its lines only, wrong first / right after, unscanned headers ignored', () => {
  const h = (bin: string, lines: unknown[], checked = true) => ({ date: '2026-11-10', location: 'FF001', binCode: bin, checked, ppBinContentCheckLines: lines });
  const headers = [
    h('B-02', [line('B-02', 'K', '', 1, 1, 'Matched')]),
    h('a-01', [line('A-01', 'M', 'S', 1, 1, 'Matched'), line('A-01', 'N', '', 0, 2, 'Not_x0020_Scanned'), line('A-01', 'P', '', 1, 2, 'Qty_x0020_Lower_x0020_Than_x0020_Bin')]),
    h('A-01', [line('A-01', 'Q', '', 3, 0, 'Misplaced', { actualBinCodes: 'C-03' })]),
    h('Z-99', [line('Z-99', 'R', '', 0, 1, 'Not_x0020_Scanned')], false),
  ];
  const a = binDayLines(headers, ' a-01 ');
  assert.equal(a.binCode, 'A-01');
  assert.equal(a.scanned, true);
  assert.deepEqual(a.wrongLines.map((l) => l.itemNo), ['N', 'P', 'Q'], 'both headers of the bin, case-insensitive, BC order');
  assert.deepEqual(a.rightLines.map((l) => l.itemNo), ['M']);
  assert.equal(a.bin?.wrong, 3);
  const z = binDayLines(headers, 'Z-99');
  assert.equal(z.scanned, false, 'a header nobody scanned is no scan');
  assert.deepEqual([z.wrongLines.length, z.rightLines.length], [0, 0]);
  const none = binDayLines(headers, 'X-1');
  assert.deepEqual([none.scanned, none.bin], [false, null]);
});

console.log(`\n${passed} checks passed`);
